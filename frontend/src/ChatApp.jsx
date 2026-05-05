import { useState, useRef, useEffect } from 'react';
import {
  PaperclipIcon,
  PlusIcon,
  SendIcon,
  TrashIcon,
  XIcon
} from 'lucide-react';

export default function ChatApp() {
  const [conversations, setConversations] = useState(() => {
    const saved = localStorage.getItem('rag-conversations');
    if (saved) {
      return JSON.parse(saved);
    }
    return [
      {
        id: crypto.randomUUID(),
        title: 'New Chat',
        date: new Date().toISOString(),
        messages: [
          {
            id: 1,
            role: 'assistant',
            content: 'Hello! I\'m ready to help you with your documents. Upload a PDF to get started, and then ask me any questions about it.',
          }
        ],
        files: []
      }
    ];
  });
  
  const [currentChatId, setCurrentChatId] = useState(() => conversations[0]?.id);
  const [isLoading, setIsLoading] = useState(false);
  const [inputValue, setInputValue] = useState('');
  
  const currentConversation = conversations.find(c => c.id === currentChatId) || conversations[0];
  const messages = currentConversation?.messages || [];
  const uploadedFiles = currentConversation?.files || [];

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);

  // Save to localStorage whenever conversations change
  useEffect(() => {
    localStorage.setItem('rag-conversations', JSON.stringify(conversations));
  }, [conversations]);

  // Auto-scroll to bottom when new messages arrive
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages?.length]);

  const BACKEND_URL = 'http://localhost:5000';

  const updateCurrentConversation = (updates) => {
    setConversations(prev => prev.map(c => 
      c.id === currentChatId ? { ...c, ...updates } : c
    ));
  };

    const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf') {
      alert('Please upload a valid PDF file');
      return;
    }

    setIsLoading(true);

    const formData = new FormData();
    formData.append('file', file);
    formData.append('chatId', currentChatId);

    try {
      const response = await fetch(`${BACKEND_URL}/api/upload`, {
        method: 'POST',
        body: formData,
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || data.message || 'Upload failed');
      }

      const newFileObj = { name: file.name, size: file.size };
      const updatedFiles = [...uploadedFiles, newFileObj];
      
      const newMessages = [
        ...messages,
        {
          id: messages.length + 1,
          role: 'system',
          content: `📄 File "${file.name}" uploaded successfully. ${data.file.chunksCreated} chunks stored in context.`,
        }
      ];
      
      // Update title if it's "New Chat"
      let newTitle = currentConversation.title;
      if (newTitle === 'New Chat') {
        newTitle = file.name.replace('.pdf', '');
      }

      updateCurrentConversation({ messages: newMessages, files: updatedFiles, title: newTitle });
    } catch (error) {
      console.error('Upload error:', error);
      updateCurrentConversation({
        messages: [
          ...messages,
          {
            id: messages.length + 1,
            role: 'system',
            content: `❌ Upload failed: ${error.message}`,
          }
        ]
      });
    } finally {
      setIsLoading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

    const handleDeleteFile = async (fileName) => {
    if (!confirm(`Are you sure you want to remove ${fileName} from the context?`)) return;
    
    setIsLoading(true);
    try {
      const response = await fetch(`${BACKEND_URL}/api/files/${encodeURIComponent(fileName)}?chatId=${currentChatId}`, {
        method: 'DELETE',
      });
      
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || data.message || 'Deletion failed');
      }

      const updatedFiles = uploadedFiles.filter(f => f.name !== fileName);
      const newMessages = [
        ...messages,
        {
          id: messages.length + 1,
          role: 'system',
          content: `🗑️ File "${fileName}" removed from context.`,
        }
      ];

      updateCurrentConversation({ messages: newMessages, files: updatedFiles });
    } catch (error) {
      console.error('Delete error:', error);
      alert(`Failed to delete file: ${error.message}`);
    } finally {
      setIsLoading(false);
    }
  };

    const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!inputValue.trim()) return;

    const userContent = inputValue.trim();
    const userMessage = {
      id: messages.length + 1,
      role: 'user',
      content: userContent,
    };
    
    let newTitle = currentConversation.title;
    if (newTitle === 'New Chat' && uploadedFiles.length === 0) {
      newTitle = userContent.slice(0, 30) + (userContent.length > 30 ? '...' : '');
    }

    updateCurrentConversation({ 
      messages: [...messages, userMessage],
      title: newTitle
    });
    setInputValue('');
    setIsLoading(true);

    try {
      const response = await fetch(`${BACKEND_URL}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: userContent, chatId: currentChatId }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || data.message || response.statusText || 'Chat request failed');
      }

      if (!data.success) {
        throw new Error(data.error || data.answer || 'Chat request failed');
      }

      let answer = data.answer || 'No response received from the server.';
      if (data.sources?.length) {
        const sourcesText = data.sources
          .map(
            (source, index) =>
              `${index + 1}. ${source.source || 'Unknown'} (Chunk #${source.chunkIndex}, score: ${Math.round(
                (source.score ?? 0) * 100,
              )}%)`,
          )
          .join('\n');
        answer += `\n\n📚 Sources:\n${sourcesText}`;
      }

      // Re-fetch messages in case they updated during await
      setConversations(prev => prev.map(c => {
        if (c.id === currentChatId) {
          return {
            ...c,
            messages: [
              ...c.messages,
              {
                id: c.messages.length + 1,
                role: 'assistant',
                content: answer,
              }
            ]
          };
        }
        return c;
      }));
    } catch (error) {
      console.error('Chat error:', error);
      setConversations(prev => prev.map(c => {
        if (c.id === currentChatId) {
          return {
            ...c,
            messages: [
              ...c.messages,
              {
                id: c.messages.length + 1,
                role: 'assistant',
                content: `❌ Error: ${error.message}`,
              }
            ]
          };
        }
        return c;
      }));
    } finally {
      setIsLoading(false);
    }
  };

    const handleNewChat = () => {
    const newId = crypto.randomUUID();
    const newChat = {
      id: newId,
      title: 'New Chat',
      date: new Date().toISOString(),
      messages: [
        {
          id: 1,
          role: 'assistant',
          content: 'Hello! I\'m ready to help you with your documents. Upload a PDF to get started, and then ask me any questions about it.',
        }
      ],
      files: []
    };
    setConversations(prev => [newChat, ...prev]);
    setCurrentChatId(newId);
  };

    const handleClearHistory = () => {
    if(confirm("Are you sure you want to delete all chats? This cannot be undone.")) {
      const newId = crypto.randomUUID();
      setConversations([{
        id: newId,
        title: 'New Chat',
        date: new Date().toISOString(),
        messages: [{ id: 1, role: 'assistant', content: 'History cleared. Hello!' }],
        files: []
      }]);
      setCurrentChatId(newId);
    }
  };

    const handleDeleteChat = async (chatId, e) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to delete this chat and its context?')) return;

    setIsLoading(true);
    try {
      const response = await fetch(`${BACKEND_URL}/api/chat/${chatId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
         console.error('Backend failed to delete chat vectors');
      }

      setConversations(prev => {
        const remaining = prev.filter(c => c.id !== chatId);
        if (remaining.length === 0) {
          const newId = crypto.randomUUID();
          setCurrentChatId(newId);
          return [{
            id: newId,
            title: 'New Chat',
            date: new Date().toISOString(),
            messages: [{ id: 1, role: 'assistant', content: 'Hello! I\'m ready to help you.' }],
            files: []
          }];
        }
        if (currentChatId === chatId) {
          setCurrentChatId(remaining[0].id);
        }
        return remaining;
      });
    } catch (error) {
      console.error('Delete chat error:', error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex h-screen bg-gray-900">
      {/* ==================== SIDEBAR ==================== */}
      <div className="w-64 bg-gray-800 border-r border-gray-700 flex flex-col">
        {/* Header */}
        <div className="p-4 border-b border-gray-700">
          <button
            onClick={handleNewChat}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors text-white"
          >
            <PlusIcon size={18} />
            <span>New Chat</span>
          </button>
        </div>

        {/* Conversation History */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          <h3 className="text-xs font-semibold text-gray-400 uppercase px-2 py-1 mb-3">
            Conversations
          </h3>
          {conversations.map((conv) => (
            <div key={conv.id} className="relative group">
              <button
                onClick={() => setCurrentChatId(conv.id)}
                className={`w-full text-left px-3 py-2 rounded-lg transition-colors text-sm truncate pr-8 ${
                  conv.id === currentChatId ? 'bg-gray-700 text-white font-medium' : 'text-gray-300 hover:bg-gray-700/50'
                }`}
              >
                {conv.title}
              </button>
              <button
                onClick={(e) => handleDeleteChat(conv.id, e)}
                className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 p-1 text-gray-400 hover:text-red-400 transition-opacity"
                title="Delete Chat"
              >
                <TrashIcon size={14} />
              </button>
            </div>
          ))}
        </div>

        {/* Divider */}
        <div className="border-t border-gray-700"></div>

        {/* Upload Section & Files */}
        <div className="p-4 border-t border-gray-700 flex flex-col max-h-64">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 mb-3 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed rounded-lg transition-colors font-medium text-white"
          >
            <PaperclipIcon size={18} />
            <span>Upload PDF</span>
          </button>

          {/* Attached Files List */}
          {uploadedFiles.length > 0 && (
            <div className="flex-1 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
              <h4 className="text-xs font-semibold text-gray-400 uppercase mb-1">Attached Context</h4>
              {uploadedFiles.map((f, idx) => (
                <div key={idx} className="bg-gray-700 rounded-lg p-2 text-sm flex justify-between items-center group">
                  <div className="overflow-hidden pr-2">
                    <p className="text-gray-200 truncate text-xs" title={f.name}>
                      {f.name}
                    </p>
                    <p className="text-gray-400 text-[10px] mt-0.5">
                      {(f.size / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <button 
                    onClick={() => handleDeleteFile(f.name)}
                    disabled={isLoading}
                    className="text-gray-400 hover:text-red-400 p-1 opacity-0 group-hover:opacity-100 transition-opacity focus:opacity-100"
                    title="Remove from context"
                  >
                    <XIcon size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-gray-700 flex justify-between items-center text-xs text-gray-400">
          <p>RAG Chat v1.0</p>
          <button onClick={handleClearHistory} className="hover:text-red-400 transition-colors" title="Delete all history">
            Clear
          </button>
        </div>
      </div>

      {/* ==================== MAIN CHAT AREA ==================== */}
      <div className="flex-1 flex flex-col bg-gray-900">
        {/* Header */}
        <div className="border-b border-gray-700 bg-gray-800 px-6 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-white">{currentConversation?.title || 'Chat with Your Data'}</h1>
            <p className="text-sm text-gray-400 mt-1">
              {uploadedFiles.length > 0 
                ? `${uploadedFiles.length} document(s) in context` 
                : 'Upload a PDF to give me context'}
            </p>
          </div>
          <button
            onClick={() => {
              if(confirm('Are you sure you want to clear this chat?')) {
                updateCurrentConversation({ messages: [
                  { id: 1, role: 'assistant', content: 'Chat cleared. How can I help you with your documents?' }
                ]});
              }
            }}
            className="p-2 hover:bg-gray-700 rounded-lg transition-colors"
            title="Clear chat messages"
          >
            <TrashIcon size={20} className="text-gray-400 hover:text-red-400" />
          </button>
        </div>

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {messages.map((message) => (
            <div
              key={message.id}
              className={`flex ${
                message.role === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div
                className={`max-w-2xl px-4 py-3 rounded-lg ${
                  message.role === 'user'
                    ? 'bg-blue-600 text-white rounded-br-none'
                    : message.role === 'system'
                    ? 'bg-gray-700 text-gray-200 rounded-bl-none text-sm'
                    : 'bg-gray-700 text-gray-100 rounded-bl-none'
                }`}
              >
                <p className="leading-relaxed whitespace-pre-wrap">{message.content}</p>
              </div>
            </div>
          ))}

          {/* Loading indicator */}
          {isLoading && (
            <div className="flex justify-start">
              <div className="bg-gray-700 text-gray-100 px-4 py-3 rounded-lg rounded-bl-none">
                <div className="flex gap-1">
                  <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"></div>
                  <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce delay-100"></div>
                  <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce delay-200"></div>
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Area */}
        <div className="border-t border-gray-700 bg-gray-800 px-6 py-4">
          <form onSubmit={handleSendMessage} className="max-w-4xl mx-auto">
            <div className="flex gap-3">
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Ask a question about your documents..."
                className="flex-1 bg-gray-700 text-white placeholder-gray-400 rounded-lg px-4 py-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
                disabled={isLoading}
              />
              <button
                type="submit"
                disabled={isLoading || !inputValue.trim()}
                className="bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white px-4 py-3 rounded-lg transition-colors font-medium flex items-center gap-2"
              >
                <SendIcon size={18} />
                <span>Send</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
