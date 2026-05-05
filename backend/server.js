const express = require('express');
const cors = require('cors');
const multer = require('multer');
const dotenv = require('dotenv');
const pdfParse = require('pdf-parse');
const { Pinecone } = require('@pinecone-database/pinecone');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { RecursiveCharacterTextSplitter } = require('@langchain/textsplitters');

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Handle crashes gracefully
process.on('uncaughtException', (err) => {
  console.error('🔥 UNCAUGHT EXCEPTION:', err.message);
  console.error(err.stack);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('🔥 UNHANDLED REJECTION:', reason);
});


// Initialize Pinecone
const pineconeConfig = {
  apiKey: process.env.PINECONE_API_KEY,
  // Pinecone v7 uses apiKey and host (optional if using index names)
};

const pinecone = new Pinecone({
  apiKey: process.env.PINECONE_API_KEY,
});

// Initialize Google Generative AI
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);

// Get Pinecone index
let pineconeIndex;
(async () => {
  try {
    pineconeIndex = pinecone.index(process.env.PINECONE_INDEX_NAME);
    console.log('✓ Connected to Pinecone index:', process.env.PINECONE_INDEX_NAME);
  } catch (error) {
    console.error('Failed to connect to Pinecone:', error.message);
  }
})();


// Enable CORS
app.use(cors());

// Parse JSON request bodies
app.use(express.json());

// Configure multer for in-memory file uploads
const storage = multer.memoryStorage();
const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    // Only accept PDF files
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'));
    }
  }
});


// Health check route
app.get('/health', (req, res) => {
  res.json({ status: 'Server is running' });
});

// Upload PDF route
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    if (!pineconeIndex) {
      return res.status(500).json({ error: 'Pinecone index not initialized' });
    }

    console.log(`📄 Processing file: ${req.file.originalname}`);

        let pdfText = '';
    
    try {
      if (typeof pdfParse === 'function') {
        // standard/original pdf-parse (v1.1.1)
        const data = await pdfParse(req.file.buffer);
        pdfText = data.text;
      } else if (pdfParse && pdfParse.PDFParse) {
        // new pdf-parse (v2.x.x / Mehmet Kozan)
        const parser = new pdfParse.PDFParse({ data: req.file.buffer });
        const result = await parser.getText();
        pdfText = result.text;
        await parser.destroy();
      } else if (pdfParse && typeof pdfParse.default === 'function') {
        // ESM-to-CJS default export fallback
        const data = await pdfParse.default(req.file.buffer);
        pdfText = data.text;
      } else {
        // Try the imported PDFParse if it was previously destructured (unlikely now)
        throw new Error('PDF parsing library is not a function or missing PDFParse class');
      }
    } catch (parseErr) {
      console.error('PDF Extraction Error:', parseErr.message);
      throw new Error(`PDF parsing failed: ${parseErr.message}`);
    }

    if (!pdfText || pdfText.trim().length === 0) {
      return res.status(400).json({ error: 'PDF contains no extractable text' });
    }

    console.log(`✓ Extracted ${pdfText.length} characters from PDF`);

        const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: 1000,
      chunkOverlap: 200,
    });

    const chunks = await splitter.splitText(pdfText);
    const filteredChunks = chunks.filter(chunk => chunk && chunk.trim().length > 0);
    console.log(`✓ Split text into ${chunks.length} chunks (${filteredChunks.length} non-empty)`);

    if (filteredChunks.length === 0) {
      return res.status(400).json({ error: 'PDF contains no extractable text after splitting' });
    }

        console.log('🔄 Generating embeddings for chunks using Google AI...');
    const embeddingModel = genAI.getGenerativeModel({ model: "gemini-embedding-001" });
    
    // Batch process embeddings to stay within rate limits and improve performance
    const batchSize = 20; // Reduced batch size for stability
    let allVectors = [];
    const fileName = req.file.originalname.replace(/\.[^/.]+$/, '');
    const timestamp = Date.now();
    
    // Retrieve chatId from req.body (added by multer)
    const chatId = req.body.chatId || 'default';

    for (let i = 0; i < filteredChunks.length; i += batchSize) {
      const batchChunks = filteredChunks.slice(i, i + batchSize);
      console.log(`  - Processing batch ${Math.floor(i / batchSize) + 1} (${batchChunks.length} chunks)...`);
      
      try {
        const results = await Promise.all(
          batchChunks.map(async (chunk) => {
            const result = await embeddingModel.embedContent({
              content: { parts: [{ text: chunk }] },
              outputDimensionality: 768
            });
            if (!result || !result.embedding || !result.embedding.values) {
              throw new Error('Failed to generate embedding for a chunk');
            }
            return result.embedding.values;
            })
            );
        const batchVectors = batchChunks.map((chunk, index) => ({
          id: `${fileName}_chunk_${i + index}_${timestamp}`,
          values: results[index],
          metadata: {
            text: chunk,
            source: req.file.originalname,
            chunkIndex: i + index,
            chatId: chatId // Add chatId to metadata for filtering
          },
        }));
        
        allVectors = allVectors.concat(batchVectors);
      } catch (batchError) {
        console.error(`  ❌ Error in batch ${Math.floor(i / batchSize) + 1}:`, batchError.message);
        throw batchError; // Re-throw to be caught by the outer catch block
      }
    }
    
    console.log(`✓ Generated ${allVectors.length} total embeddings`);

    if (allVectors.length === 0) {
      throw new Error('No vectors were generated for the uploaded PDF');
    }

    // Log the first vector as a sample to verify structure
    console.log('  - Sample vector structure:', {
      id: allVectors[0].id,
      valuesLength: allVectors[0].values.length,
      metadataKeys: Object.keys(allVectors[0].metadata)
    });

        console.log(`📤 Upserting vectors to Pinecone for chat: ${chatId}...`);
    // Using default namespace, relying on metadata filtering
    await pineconeIndex.upsert({ records: allVectors });
    console.log(`✓ Successfully upserted ${allVectors.length} vectors to Pinecone`);

    res.json({
      success: true,
      message: 'PDF processed and stored successfully',
      file: {
        originalName: req.file.originalname,
        size: req.file.size,
        chunksCreated: filteredChunks.length,
        embeddingsGenerated: allVectors.length,
        vectorsUpserted: allVectors.length,
        chatId: chatId
      }
    });
  } catch (error) {
    console.error('Upload error:', error.message);
    res.status(500).json({ error: `File processing failed: ${error.message}` });
  }
});

// Chat route
app.post('/api/chat', async (req, res) => {
  try {
    const { message, chatId = 'default' } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    if (!pineconeIndex) {
      return res.status(500).json({ error: 'Pinecone index not initialized' });
    }

    console.log(`💬 Chat message received for chat ${chatId}: ${message}`);

        console.log('🔄 Generating embedding for user message using Google AI...');
    const embeddingModel = genAI.getGenerativeModel({ model: "gemini-embedding-001" });
    const embeddingResult = await embeddingModel.embedContent({
      content: { parts: [{ text: message }] },
      outputDimensionality: 768
    });
    const messageEmbedding = embeddingResult.embedding.values;

        console.log(`🔍 Querying Pinecone for relevant documents in chat ${chatId}...`);
    const queryResponse = await pineconeIndex.query({
      vector: messageEmbedding,
      topK: 3,
      includeMetadata: true,
      filter: { chatId: { $eq: chatId } }
    });

    // Extract relevant context from query results
    const contextChunks = queryResponse.matches
      .filter(match => match.metadata && match.metadata.text)
      .map(match => match.metadata.text)
      .join('\n\n');

    console.log(`✓ Retrieved ${queryResponse.matches.length} relevant documents`);

    if (queryResponse.matches.length === 0) {
      return res.json({
        success: false,
        answer: 'No relevant documents found in the knowledge base. Please upload documents first.',
        sources: [],
      });
    }

        const prompt = `You are a helpful assistant. Answer the question based strictly on the provided context. If the answer is not in the context, say "I don't have enough information to answer this question."

Context:
${contextChunks}

Question: ${message}

Answer:`;

    console.log('🤖 Getting response from Gemini...');
    
        let answer = "";
    try {
        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
        const result = await model.generateContent(prompt);
        answer = (await result.response).text();
    } catch (genError) {
        if (genError.message && genError.message.includes("503")) {
            console.log('⚠️ 503 Service Unavailable from gemini-2.5-flash, falling back to gemini-1.5-flash...');
            const fallbackModel = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
            const result = await fallbackModel.generateContent(prompt);
            answer = (await result.response).text();
        } else {
            throw genError;
        }
    }

    console.log('✓ Received response from Gemini');

    res.json({
      success: true,
      answer: answer,
      sources: queryResponse.matches.map(match => ({
        source: match.metadata?.source || 'Unknown',
        chunkIndex: match.metadata?.chunkIndex || 0,
        score: match.score,
      })),
    });
  } catch (error) {
    console.error('Chat error:', error.message);
    res.status(500).json({ error: `Chat request failed: ${error.message}` });
  }
});

// Delete file route
app.delete('/api/files/:filename', async (req, res) => {
  try {
    const filename = req.params.filename;
    const chatId = req.query.chatId || 'default';

    if (!pineconeIndex) {
      return res.status(500).json({ error: 'Pinecone index not initialized' });
    }

    console.log(`🗑️ Deleting file ${filename} from chat ${chatId}...`);
    
    // Use metadata filter for deletion to support all Pinecone tiers
    // The pinecone SDK deleteMany method accepts options or filter directly
    try {
      await pineconeIndex.deleteMany({ chatId: { $eq: chatId }, source: { $eq: filename } });
    } catch (deleteErr) {
      console.log('Trying alternative delete filter format...', deleteErr.message);
      // Fallback for older Pinecone SDK patterns
      await pineconeIndex.deleteMany({ filter: { chatId: chatId, source: filename } });
    }
    
    console.log(`✓ Successfully deleted file ${filename}`);
    res.json({ success: true, message: 'File deleted successfully' });
  } catch (error) {
    console.error('Delete error:', error.message);
    res.status(500).json({ error: `File deletion failed: ${error.message}` });
  }
});

// Delete entire chat context route
app.delete('/api/chat/:chatId', async (req, res) => {
  try {
    const chatId = req.params.chatId;

    if (!pineconeIndex) {
      return res.status(500).json({ error: 'Pinecone index not initialized' });
    }

    console.log(`🗑️ Deleting all vectors for chat ${chatId}...`);
    
    try {
      await pineconeIndex.deleteMany({ chatId: { $eq: chatId } });
    } catch (deleteErr) {
      console.log('Trying alternative delete filter format...', deleteErr.message);
      await pineconeIndex.deleteMany({ filter: { chatId: chatId } });
    }
    
    console.log(`✓ Successfully deleted chat context ${chatId}`);
    res.json({ success: true, message: 'Chat deleted successfully' });
  } catch (error) {
    console.error('Delete error:', error.message);
    res.status(500).json({ error: `Chat deletion failed: ${error.message}` });
  }
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  
  // Handle multer errors
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }

  if (err.message === 'Only PDF files are allowed') {
    return res.status(400).json({ error: err.message });
  }

  res.status(500).json({ error: 'Internal server error' });
});


app.listen(PORT, () => {
  console.log(`🚀 RAG Server is running on http://localhost:${PORT}`);
  console.log(`📝 Upload endpoint: POST http://localhost:${PORT}/api/upload`);
  console.log(`💬 Chat endpoint: POST http://localhost:${PORT}/api/chat`);
});
