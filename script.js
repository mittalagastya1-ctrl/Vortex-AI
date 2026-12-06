
const API_URL = window.VORTEX_CONFIG?.API_URL || "http://localhost:3000";
const STORAGE_KEY = "vortex_conversations";
const TOKEN_KEY = "vortex_api_token";
const CHAT_TIMEOUT_MS = 120000;
const HEALTH_TIMEOUT_MS = 5000;

function getToken() {
    let token = localStorage.getItem(TOKEN_KEY);

    if (!token) {
        token = window.prompt("Enter your Vortex API access token:");
        if (token?.trim()) {
            token = token.trim();
            localStorage.setItem(TOKEN_KEY, token);
        }
    }

    return token;
}

function initializeApp() {
    const requiredIds = [
        "messageInput", "sendButton", "messages", "welcome",
        "chatList", "statusDot", "connectionStatus", "chatArea",
        "newChat", "clearChat"
    ];

    const elements = {};
    for (const id of requiredIds) {
        const element = document.getElementById(id);
        if (!element) {
            console.error(`Vortex: missing HTML element #${id}`);
            return;
        }
        elements[id] = element;
    }

    const {
        messageInput, sendButton, messages, welcome, chatList,
        statusDot, connectionStatus, chatArea, newChat, clearChat
    } = elements;

    let conversations = loadConversations();
    let currentChatId = null;
    let activeRequest = null;
    let isCheckingConnection = false;

    function loadConversations() {
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
            if (!Array.isArray(saved)) return [];

            return saved.filter(chat =>
                chat && typeof chat.id === "string" &&
                Array.isArray(chat.messages)
            ).map(chat => ({
                id: chat.id,
                title: typeof chat.title === "string" ? chat.title : "New conversation",
                messages: chat.messages.filter(message =>
                    message &&
                    ["user", "assistant"].includes(message.role) &&
                    typeof message.content === "string"
                )
            }));
        } catch {
            return [];
        }
    }

    function saveConversations() {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    }

    function createChat() {
        const chat = {
            id: crypto.randomUUID(),
            title: "New conversation",
            messages: []
        };

        conversations.unshift(chat);
        currentChatId = chat.id;
        saveConversations();
        renderMessages();
        renderChatList();
    }

    function getCurrentChat() {
        return conversations.find(chat => chat.id === currentChatId);
    }

    function scrollToBottom() {
        chatArea.scrollTop = chatArea.scrollHeight;
    }

    function renderChatList() {
        chatList.replaceChildren();

        conversations.forEach(chat => {
            const row = document.createElement("div");
            row.className = "chat-row";

            const item = document.createElement("div");
            item.className = "chat-item";
            item.textContent = chat.title;
            item.title = chat.title;

            if (chat.id === currentChatId) item.classList.add("active");

            item.addEventListener("click", () => {
                currentChatId = chat.id;
                renderMessages();
                renderChatList();
            });

            const deleteButton = document.createElement("button");
            deleteButton.className = "delete-chat";
            deleteButton.textContent = "×";
            deleteButton.title = "Delete conversation";

            deleteButton.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();

                if (!window.confirm(`Delete "${chat.title}"?`)) return;

                if (activeRequest?.chatId === chat.id) {
                    activeRequest.controller.abort();
                    activeRequest = null;
                    sendButton.disabled = false;
                }

                conversations = conversations.filter(c => c.id !== chat.id);

                if (currentChatId === chat.id) {
                    currentChatId = conversations[0]?.id || null;
                }

                if (!conversations.length) createChat();
                else {
                    saveConversations();
                    renderMessages();
                    renderChatList();
                }
            });

            row.append(item, deleteButton);
            chatList.appendChild(row);
        });
    }

    function addMessageToScreen(role, content) {
        const wrapper = document.createElement("div");
        wrapper.className = `message ${role}`;

        const avatar = document.createElement("div");
        avatar.className = "message-avatar";
        avatar.textContent = role === "user" ? "U" : "V";

        const messageContent = document.createElement("div");
        messageContent.className = "message-content";

        const name = document.createElement("div");
        name.className = "message-name";
        name.textContent = role === "user" ? "You" : "Vortex";

        const text = document.createElement("div");
        text.className = "message-text";
        text.textContent = content;
        text.style.whiteSpace = "pre-wrap";

        messageContent.append(name, text);
        wrapper.append(avatar, messageContent);
        messages.appendChild(wrapper);
    }

    function renderMessages() {
        messages.replaceChildren();
        const chat = getCurrentChat();

        if (!chat || !chat.messages.length) {
            welcome.style.display = "block";
            return;
        }

        welcome.style.display = "none";

        chat.messages.forEach(message =>
            addMessageToScreen(message.role, message.content)
        );

        if (activeRequest?.chatId === chat.id) {
            const typing = document.createElement("div");
            typing.className = "typing";
            typing.textContent = "Vortex is thinking...";
            messages.appendChild(typing);
        }

        scrollToBottom();
    }

    async function sendMessage() {
        const content = messageInput.value.trim();
        if (!content || activeRequest) return;

        if (!getCurrentChat()) createChat();

        const chat = getCurrentChat();

        chat.messages.push({ role: "user", content });

        if (chat.title === "New conversation") {
            chat.title = content.substring(0, 30);
        }

        messageInput.value = "";
        messageInput.style.height = "auto";

        const token = getToken();
        if (!token) {
            chat.messages.pop();
            renderMessages();
            addMessageToScreen("assistant", "An API access token is required.");
            return;
        }

        const request = {
            chatId: chat.id,
            controller: new AbortController(),
            timedOut: false
        };

        activeRequest = request;
        sendButton.disabled = true;

        saveConversations();
        renderMessages();
        renderChatList();

        const timeoutId = setTimeout(() => {
            request.timedOut = true;
            request.controller.abort();
        }, CHAT_TIMEOUT_MS);

        try {
            const response = await fetch(`${API_URL}/api/chat`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${token}`
                },
                signal: request.controller.signal,
                body: JSON.stringify({
                    history: chat.messages
                })
            });

            if (response.status === 401) {
                localStorage.removeItem(TOKEN_KEY);
                throw new Error("Your API token was rejected. Reload and enter the correct token.");
            }

            if (!response.ok) {
                const error = await response.json().catch(() => ({}));
                throw new Error(error.error || `Server error: ${response.status}`);
            }

            const data = await response.json();

            if (typeof data.reply !== "string" || !data.reply.trim()) {
                throw new Error("The model returned an empty response.");
            }

            if (activeRequest !== request) return;

            chat.messages.push({
                role: "assistant",
                content: data.reply
            });

            saveConversations();

        } catch (error) {
            if (activeRequest !== request) return;

            console.error("Vortex error:", error);

            if (currentChatId === chat.id) {
                renderMessages();

                const message = request.timedOut
                    ? "The model took too long to respond. Try again."
                    : error.message || "Could not connect to Vortex.";

                addMessageToScreen("assistant", message);
                scrollToBottom();
            }
        } finally {
            clearTimeout(timeoutId);

            if (activeRequest === request) {
                activeRequest = null;
                if (currentChatId === chat.id) renderMessages();
            }

            sendButton.disabled = activeRequest !== null;
        }
    }

    newChat.addEventListener("click", createChat);

    clearChat.addEventListener("click", () => {
        const chat = getCurrentChat();
        if (!chat) return;

        if (activeRequest?.chatId === chat.id) {
            activeRequest.controller.abort();
            activeRequest = null;
            sendButton.disabled = false;
        }

        chat.messages = [];
        chat.title = "New conversation";
        saveConversations();
        renderMessages();
        renderChatList();
    });

    sendButton.addEventListener("click", sendMessage);

    messageInput.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            sendMessage();
        }
    });

    messageInput.addEventListener("input", () => {
        messageInput.style.height = "auto";
        messageInput.style.height =
            `${Math.min(messageInput.scrollHeight, 150)}px`;
    });

    document.querySelectorAll(".suggestion").forEach(button => {
        button.addEventListener("click", () => {
            if (activeRequest) return;
            messageInput.value = button.dataset.prompt || "";
            sendMessage();
        });
    });

    async function checkConnection() {
        if (isCheckingConnection) return;
        isCheckingConnection = true;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

        try {
            const response = await fetch(`${API_URL}/health`, {
                signal: controller.signal,
                cache: "no-store"
            });

            if (!response.ok) throw new Error("Backend unavailable");

            statusDot.classList.remove("offline");
            statusDot.classList.add("online");
            connectionStatus.textContent = "Connected";
        } catch {
            statusDot.classList.remove("online");
            statusDot.classList.add("offline");
            connectionStatus.textContent = "Disconnected";
        } finally {
            clearTimeout(timeoutId);
            isCheckingConnection = false;
        }
    }

    if (conversations.length) {
        currentChatId = conversations[0].id;
        renderMessages();
        renderChatList();
    } else {
        createChat();
    }

    sendButton.disabled = false;
    checkConnection();
    setInterval(checkConnection, 10000);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeApp, { once: true });
} else {
    initializeApp();
}
