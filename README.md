# AI-Powered RAG Application 🧠

A production-ready Retrieval-Augmented Generation (RAG) application built with React, Node.js, and Google's Generative AI. This application allows users to upload PDF documents and have intelligent, context-aware conversations with an AI assistant strictly based on the uploaded data.

## ✨ Features

- **Document Ingestion:** Upload PDF files which are automatically parsed and split into semantic chunks.
- **Strict Context Isolation:** Each chat session has its own unique Pinecone namespace (simulated via metadata filtering), guaranteeing that documents from one conversation do not bleed into another.
- **Advanced Vector Search:** Utilizes **Pinecone** vector database to perform high-speed similarity searches against document chunks.
- **Generative AI Responses:** Powered by **Google Gemini (gemini-2.5-flash / 1.5-flash fallback)** for fast, highly accurate, and context-grounded answers.
- **Intelligent Embeddings:** Uses Google's **gemini-embedding-001** model, specifically compressed to `768` dimensions to match Pinecone constraints while preserving semantic density.
- **Persistent Sessions:** All conversations and active document contexts are saved to local browser storage, allowing you to resume past chats instantly.
- **Fine-Grained Context Control:** Users can view attached PDFs for the current chat and delete them dynamically. Removing a PDF instantly purges its vectors from Pinecone.

## 🛠️ Tech Stack

### Frontend
- **React 18** (Vite)
- **Tailwind CSS** (for modern, ChatGPT-like UI)
- **Lucide React** (Icons)

### Backend
- **Node.js & Express.js**
- **@google/generative-ai:** Core SDK for interacting with Gemini language and embedding models.
- **@pinecone-database/pinecone:** Serverless vector database for storing and querying high-dimensional data.
- **LangChain:** Used specifically for the `RecursiveCharacterTextSplitter` to chunk PDF text semantically with overlap.
- **pdf-parse:** For extracting raw text buffers from uploaded PDFs.
- **Multer:** In-memory multipart/form-data handling.

## 🧩 How Vector Embeddings Work in this Project

Retrieval-Augmented Generation (RAG) bridges the gap between a Large Language Model's (LLM) general knowledge and your private data.

1. **Chunking:** When a PDF is uploaded, LangChain splits the document into 1000-character chunks with a 200-character overlap. The overlap ensures context isn't lost at the boundaries of chunks.
2. **Embedding:** Each chunk is sent to Google's `gemini-embedding-001` model. This model converts the raw text into a high-dimensional mathematical vector (an "embedding"). Vectors that are closer together in this mathematical space represent texts that share similar semantic meaning. We explicitly configure the model to output exactly `768` dimensions.
3. **Storage:** These vectors are upserted into **Pinecone**. To ensure strict chat isolation, each vector is tagged with metadata: `{ chatId: "uuid", source: "filename.pdf" }`.
4. **Retrieval:** When you ask a question, your query is also embedded into a vector. Pinecone calculates the "cosine similarity" between your question's vector and the document vectors, filtering strictly by your active `chatId`. It returns the top 3 most relevant chunks.
5. **Generation:** The backend constructs a prompt combining the retrieved chunks and your original question, instructing **Gemini 2.5 Flash** to answer *only* using the provided context.

## 🚀 Local Setup Instructions

### Prerequisites
- Node.js (v18+)
- A [Pinecone](https://pinecone.io/) account and API Key. Create an index with exactly **768 dimensions** and the **cosine** metric.
- A [Google AI Studio](https://aistudio.google.com/) account and API Key.

### 1. Clone the repository
```bash
git clone https://github.com/yourusername/rag-project.git
cd rag-project
```

### 2. Backend Setup
```bash
cd backend
npm install
```
Create a `.env` file in the `backend` directory:
```env
PORT=5000
PINECONE_API_KEY=your_pinecone_api_key
PINECONE_INDEX_NAME=your_index_name
GEMINI_API_KEY=your_gemini_api_key
```
Start the backend server:
```bash
npm start
```

### 3. Frontend Setup
Open a new terminal window:
```bash
cd frontend
npm install
npm run dev
```

The application will be running at `http://localhost:5174` (or port specified by Vite).