"use strict";

/* =========================================================
   VORTEX AI — FRONTEND CHAT + FILE UPLOADS
   Requires the matching local Express/Ollama backend.
   ========================================================= */

const API_URL = (window.VORTEX_CONFIG?.API_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const STORAGE_KEY = "vortex_conversations";
const TOKEN_KEY = "a9b33e8be3b741afba350d157ac6a52b06cfa609368e4ce8bc7b7591a0fa4df3";

const CHAT_TIMEOUT_MS = 240000;
const HEALTH_TIMEOUT_MS = 5000;
const MAX_FILES = 5;
const MAX_FILE_SIZE = 12 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([
    "png", "jpg", "jpeg", "webp",
    "pdf", "docx", "xlsx",
    "txt", "md", "csv", "json",
    "js", "ts", "jsx", "tsx", "py",
    "html", "css", "xml", "yaml", "yml", "sql", "log"
]);

const MODEL_LABELS = {
    auto: "Auto · Recommended",
    "qwen3:8b": "Qwen3 8B · General",
    "qwen2.5-coder:7b": "Qwen2.5 Coder 7B · Code",
    "qwen2.5vl:7b": "Qwen2.5 VL 7B · Vision"
};

function getToken() {
    let token = localStorage.getItem(TOKEN_KEY);

    if (!token) {
        token = window.prompt(
            "Enter the Vortex API token from your backend .env file:"
        );

        if (token?.trim()) {
            token = token.trim();
            localStorage.setItem(TOKEN_KEY, token);
        }
    }

    return token?.trim() || "";
}

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";

    const units = ["B", "KB", "MB", "GB"];
    const unitIndex = Math.min(
        Math.floor(Math.log(bytes) / Math.log(1024)),
        units.length - 1
    );

    const amount = bytes / (1024 ** unitIndex);
    return `${amount.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function getExtension(fileName) {
    const dotIndex = fileName.lastIndexOf(".");
    return dotIndex >= 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
}

function getFileMetadata(file) {
    return {
        name: file.name,
        size: file.size,
        type: file.type || "application/octet-stream"
    };
}

function initializeApp() {
    const ids = [
        "messageInput", "sendButton", "messages", "welcome", "chatList",
        "statusDot", "connectionStatus", "chatArea", "newChat", "clearChat",
        "fileInput", "attachButton", "attachmentPreview", "modelSelect",
        "advancedThinking", "modelLabel", "dropZone", "dropOverlay", "historyCount"
    ];

    const elements = {};

    for (const id of ids) {
        const element = document.getElementById(id);
        if (!element) {
            console.error(`Vortex: missing required HTML element #${id}`);
            return;
        }
        elements[id] = element;
    }

    const {
        messageInput,
        sendButton,
        messages,
        welcome,
        chatList,
        statusDot,
        connectionStatus,
        chatArea,
        newChat,
        clearChat,
        fileInput,
        attachButton,
        attachmentPreview,
        modelSelect,
        advancedThinking,
        modelLabel,
        dropZone,
        historyCount
    } = elements;

    let conversations = loadConversations();
    let currentChatId = null;
    let activeRequest = null;
    let isCheckingConnection = false;
    let pendingFiles = [];

    /* ------------------------------
       CONVERSATION STORAGE
    ------------------------------ */

    function loadConversations() {
        try {
            const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
            if (!Array.isArray(parsed)) return [];

            return parsed
                .filter(chat => chat && typeof chat.id === "string" && Array.isArray(chat.messages))
                .map(chat => ({
                    id: chat.id,
                    title: typeof chat.title === "string" ? chat.title : "New conversation",
                    messages: chat.messages
                        .filter(message =>
                            message &&
                            ["user", "assistant"].includes(message.role) &&
                            typeof message.content === "string"
                        )
                        .map(message => ({
                            role: message.role,
                            content: message.content,
                            attachments: Array.isArray(message.attachments)
                                ? message.attachments
                                    .filter(file => file && typeof file.name === "string")
                                    .map(file => ({
                                        name: file.name,
                                        size: Number(file.size) || 0,
                                        type: typeof file.type === "string" ? file.type : ""
                                    }))
                                : [],
                            model: typeof message.model === "string" ? message.model : "",
                            modelReason: typeof message.modelReason === "string" ? message.modelReason : "",
                            thinkingRequested: Boolean(message.thinkingRequested),
                            thinkingApplied: Boolean(message.thinkingApplied)
                        }))
                }));
        } catch (error) {
            console.warn("Vortex: unable to read conversation history.", error);
            return [];
        }
    }

    function saveConversations() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
        } catch (error) {
            console.warn("Vortex: conversation history could not be saved.", error);
        }
    }

    function getCurrentChat() {
        return conversations.find(chat => chat.id === currentChatId);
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

    function scrollToBottom() {
        chatArea.scrollTop = chatArea.scrollHeight;
    }

    /* ------------------------------
       MODEL DISPLAY
    ------------------------------ */

    function updateModelLabel(label) {
        const selectedLabel = label || MODEL_LABELS[modelSelect.value] || modelSelect.value;
        modelLabel.replaceChildren();

        const dot = document.createElement("span");
        dot.className = "model-status-dot";

        const text = document.createElement("span");
        text.textContent = selectedLabel;

        const chevron = document.createElement("span");
        chevron.className = "pill-chevron";
        chevron.textContent = "⌄";
        chevron.setAttribute("aria-hidden", "true");

        modelLabel.append(dot, text, chevron);
    }

    /* ------------------------------
       SIDEBAR HISTORY
    ------------------------------ */

    function renderChatList() {
        chatList.replaceChildren();
        historyCount.textContent = String(conversations.length);

        conversations.forEach(chat => {
            const row = document.createElement("div");
            row.className = "chat-row";
            if (chat.id === currentChatId) row.classList.add("active-row");

            const item = document.createElement("button");
            item.type = "button";
            item.className = "chat-item";
            item.textContent = chat.title;
            item.title = chat.title;

            item.addEventListener("click", () => {
                currentChatId = chat.id;
                renderMessages();
                renderChatList();
            });

            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.className = "delete-chat";
            deleteButton.textContent = "×";
            deleteButton.title = "Delete conversation";
            deleteButton.setAttribute("aria-label", `Delete ${chat.title}`);

            deleteButton.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();

                if (!window.confirm(`Delete “${chat.title}”?`)) return;

                if (activeRequest?.chatId === chat.id) {
                    activeRequest.controller.abort();
                    activeRequest = null;
                }

                conversations = conversations.filter(item => item.id !== chat.id);

                if (currentChatId === chat.id) {
                    currentChatId = conversations[0]?.id || null;
                }

                if (!conversations.length) {
                    createChat();
                } else {
                    saveConversations();
                    renderMessages();
                    renderChatList();
                }

                updateBusyState();
            });

            row.append(item, deleteButton);
            chatList.appendChild(row);
        });
    }

    /* ------------------------------
       MESSAGE RENDERING
    ------------------------------ */

    function renderAttachmentBadges(container, attachments) {
        if (!Array.isArray(attachments) || attachments.length === 0) return;

        const group = document.createElement("div");
        group.className = "message-attachments";

        attachments.forEach(file => {
            const badge = document.createElement("div");
            badge.className = "message-attachment";

            const icon = document.createElement("span");
            icon.className = "attachment-message-icon";
            icon.textContent = file.type?.startsWith("image/") ? "▧" : "▤";
            icon.setAttribute("aria-hidden", "true");

            const name = document.createElement("span");
            name.className = "attachment-message-name";
            name.textContent = file.name;
            name.title = file.name;

            badge.append(icon, name);
            group.appendChild(badge);
        });

        container.appendChild(group);
    }

    function addMessageToScreen(role, content, options = {}) {
        const wrapper = document.createElement("article");
        wrapper.className = `message ${role}`;

        const avatar = document.createElement("div");
        avatar.className = "message-avatar";
        avatar.textContent = role === "user" ? "U" : "V";
        avatar.setAttribute("aria-hidden", "true");

        const messageContent = document.createElement("div");
        messageContent.className = "message-content";

        const name = document.createElement("div");
        name.className = "message-name";
        name.textContent = role === "user" ? "You" : "Vortex";

        const text = document.createElement("div");
        text.className = "message-text";
        text.textContent = content;

        messageContent.append(name, text);
        renderAttachmentBadges(messageContent, options.attachments);

        if (role === "assistant" && options.model) {
            const meta = document.createElement("div");
            meta.className = "message-meta";

            const thinkingText = options.thinkingApplied
                ? " · Advanced thinking applied"
                : options.thinkingRequested
                    ? " · Advanced thinking not supported by this model"
                    : "";

            meta.textContent = `Model: ${options.model}${thinkingText}`;
            messageContent.appendChild(meta);
        }

        wrapper.append(avatar, messageContent);
        messages.appendChild(wrapper);
    }

    function renderTypingIndicator() {
        const typing = document.createElement("div");
        typing.className = "typing";

        const dots = document.createElement("span");
        dots.className = "typing-dots";
        dots.innerHTML = "<span></span><span></span><span></span>";

        const label = document.createElement("span");
        label.textContent = "Vortex is reviewing your message...";

        typing.append(dots, label);
        messages.appendChild(typing);
    }

    function renderMessages() {
        messages.replaceChildren();
        const chat = getCurrentChat();

        if (!chat || chat.messages.length === 0) {
            welcome.hidden = false;
            welcome.style.display = "";
            return;
        }

        welcome.hidden = true;
        welcome.style.display = "none";

        chat.messages.forEach(message => {
            addMessageToScreen(message.role, message.content, message);
        });

        if (activeRequest?.chatId === chat.id) {
            renderTypingIndicator();
        }

        scrollToBottom();
    }

    /* ------------------------------
       FILE ATTACHMENTS
    ------------------------------ */

    function revokePendingPreviews() {
        pendingFiles.forEach(item => URL.revokeObjectURL(item.previewUrl));
    }

    function clearPendingFiles() {
        revokePendingPreviews();
        pendingFiles = [];
        fileInput.value = "";
        renderAttachmentPreview();
    }

    function renderAttachmentPreview() {
        attachmentPreview.replaceChildren();
        attachmentPreview.hidden = pendingFiles.length === 0;

        pendingFiles.forEach((item, index) => {
            const file = item.file;
            const card = document.createElement("div");
            card.className = "attachment-card";

            if (file.type.startsWith("image/")) {
                const image = document.createElement("img");
                image.className = "attachment-thumb";
                image.src = item.previewUrl;
                image.alt = `Preview of ${file.name}`;
                card.appendChild(image);
            } else {
                const icon = document.createElement("div");
                icon.className = "attachment-file-icon";
                icon.textContent = getExtension(file.name).slice(0, 5) || "FILE";
                card.appendChild(icon);
            }

            const details = document.createElement("div");
            details.className = "attachment-details";

            const name = document.createElement("span");
            name.className = "attachment-name";
            name.textContent = file.name;
            name.title = file.name;

            const size = document.createElement("span");
            size.className = "attachment-size";
            size.textContent = formatBytes(file.size);

            details.append(name, size);

            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "remove-attachment";
            remove.textContent = "×";
            remove.title = `Remove ${file.name}`;
            remove.setAttribute("aria-label", `Remove ${file.name}`);

            remove.addEventListener("click", () => {
                URL.revokeObjectURL(item.previewUrl);
                pendingFiles.splice(index, 1);
                renderAttachmentPreview();
            });

            card.append(details, remove);
            attachmentPreview.appendChild(card);
        });
    }

    function addFiles(fileList) {
        const incomingFiles = Array.from(fileList || []);

        for (const file of incomingFiles) {
            if (pendingFiles.length >= MAX_FILES) {
                window.alert(`You can attach up to ${MAX_FILES} files per message.`);
                break;
            }

            const extension = getExtension(file.name);
            if (!ALLOWED_EXTENSIONS.has(extension)) {
                window.alert(
                    `“${file.name}” is not a supported file type.\n\n` +
                    "Supported: PNG, JPG, WEBP, PDF, DOCX, XLSX, text and common code files."
                );
                continue;
            }

            if (file.size > MAX_FILE_SIZE) {
                window.alert(`“${file.name}” is larger than the 12 MB per-file limit.`);
                continue;
            }

            if (pendingFiles.some(item =>
                item.file.name === file.name && item.file.size === file.size
            )) {
                continue;
            }

            pendingFiles.push({
                file,
                previewUrl: URL.createObjectURL(file)
            });
        }

        renderAttachmentPreview();
    }

    /* ------------------------------
       BUSY STATE
    ------------------------------ */

    function updateBusyState() {
        const busy = Boolean(activeRequest);
        sendButton.disabled = busy;
        attachButton.disabled = busy;
        modelSelect.disabled = busy;
        advancedThinking.disabled = busy;
    }

    /* ------------------------------
       SEND TO THE LOCAL BACKEND

       FormData contract expected by server.js:
       - history: JSON array of { role, content }
       - model: auto or a local Ollama model tag
       - advancedThinking: "true" or "false"
       - files: one or more uploaded files
    ------------------------------ */

    async function sendMessage() {
        const content = messageInput.value.trim();
        if ((!content && pendingFiles.length === 0) || activeRequest) return;

        const token = getToken();
        if (!token) return;

        if (!getCurrentChat()) createChat();

        const chat = getCurrentChat();
        const prompt = content || "Please analyse the attached image(s) and file(s).";
        const filesToSend = pendingFiles.map(item => item.file);
        const attachmentMetadata = filesToSend.map(getFileMetadata);

        chat.messages.push({
            role: "user",
            content: prompt,
            attachments: attachmentMetadata
        });

        if (chat.title === "New conversation") {
            chat.title = (content || attachmentMetadata[0]?.name || "Attachment analysis")
                .replace(/\s+/g, " ")
                .slice(0, 34);
        }

        messageInput.value = "";
        messageInput.style.height = "auto";

        const formData = new FormData();
        formData.append("history", JSON.stringify(
            chat.messages.map(message => ({
                role: message.role,
                content: message.content
            }))
        ));
        formData.append("model", modelSelect.value);
        formData.append("advancedThinking", String(advancedThinking.checked));

        filesToSend.forEach(file => {
            formData.append("files", file, file.name);
        });

        clearPendingFiles();

        const request = {
            chatId: chat.id,
            controller: new AbortController(),
            timedOut: false
        };

        activeRequest = request;
        updateBusyState();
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
                    Authorization: `Bearer ${token}`
                },
                body: formData,
                signal: request.controller.signal
            });

            if (response.status === 401) {
                localStorage.removeItem(TOKEN_KEY);
                throw new Error("The API token was rejected. Reload the page and enter the correct token.");
            }

            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(data.error || `Backend error (${response.status}).`);
            }

            if (typeof data.reply !== "string" || !data.reply.trim()) {
                throw new Error("Ollama returned an empty response.");
            }

            if (activeRequest !== request) return;

            chat.messages.push({
                role: "assistant",
                content: data.reply,
                model: data.model || "Ollama",
                modelReason: data.modelReason || "",
                thinkingRequested: Boolean(data.thinkingRequested),
                thinkingApplied: Boolean(data.thinkingApplied)
            });

            if (data.model) {
                updateModelLabel(data.model);
            }

            saveConversations();
        } catch (error) {
            if (activeRequest !== request) return;

            console.error("Vortex request failed:", error);

            if (currentChatId === chat.id) {
                const errorMessage = request.timedOut
                    ? "This request took too long. Try a smaller file, fewer attachments, or a shorter prompt."
                    : error.name === "AbortError"
                        ? "The request was cancelled."
                        : error.message || "Could not connect to the Vortex backend.";

                chat.messages.push({
                    role: "assistant",
                    content: errorMessage
                });

                saveConversations();
            }
        } finally {
            clearTimeout(timeoutId);

            if (activeRequest === request) {
                activeRequest = null;
            }

            updateBusyState();
            if (currentChatId === chat.id) renderMessages();
            renderChatList();
        }
    }

    /* ------------------------------
       EVENT LISTENERS
    ------------------------------ */

    newChat.addEventListener("click", createChat);

    clearChat.addEventListener("click", () => {
        const chat = getCurrentChat();
        if (!chat) return;

        if (activeRequest?.chatId === chat.id) {
            activeRequest.controller.abort();
            activeRequest = null;
            updateBusyState();
        }

        chat.messages = [];
        chat.title = "New conversation";
        saveConversations();
        renderMessages();
        renderChatList();
        updateModelLabel();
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
        messageInput.style.height = `${Math.min(messageInput.scrollHeight, 150)}px`;
    });

    attachButton.addEventListener("click", () => fileInput.click());

    fileInput.addEventListener("change", () => {
        addFiles(fileInput.files);
        fileInput.value = "";
    });

    ["dragenter", "dragover"].forEach(eventName => {
        dropZone.addEventListener(eventName, event => {
            event.preventDefault();
            event.stopPropagation();
            dropZone.classList.add("drag-over");
        });
    });

    ["dragleave", "drop"].forEach(eventName => {
        dropZone.addEventListener(eventName, event => {
            event.preventDefault();
            event.stopPropagation();

            if (eventName === "drop" || !dropZone.contains(event.relatedTarget)) {
                dropZone.classList.remove("drag-over");
            }
        });
    });

    dropZone.addEventListener("drop", event => {
        addFiles(event.dataTransfer?.files);
    });

    modelSelect.addEventListener("change", () => updateModelLabel());

    document.querySelectorAll(".suggestion-card").forEach(button => {
        button.addEventListener("click", () => {
            if (activeRequest) return;
            messageInput.value = button.dataset.prompt || "";
            messageInput.dispatchEvent(new Event("input"));
            sendMessage();
        });
    });

    document.addEventListener("keydown", event => {
        const isMac = navigator.platform.toUpperCase().includes("MAC");
        const shortcutPressed = isMac ? event.metaKey : event.ctrlKey;

        if (shortcutPressed && event.key.toLowerCase() === "k") {
            event.preventDefault();
            createChat();
            messageInput.focus();
        }
    });

    /* ------------------------------
       BACKEND / OLLAMA HEALTH CHECK
    ------------------------------ */

    async function checkConnection() {
        if (isCheckingConnection) return;
        isCheckingConnection = true;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

        try {
            const response = await fetch(`${API_URL}/health`, {
                method: "GET",
                cache: "no-store",
                signal: controller.signal
            });

            const data = await response.json().catch(() => ({}));
            if (!response.ok || data.ollamaConnected !== true) {
                throw new Error(data.error || "Ollama is unavailable.");
            }

            statusDot.classList.remove("offline");
            statusDot.classList.add("online");
            connectionStatus.textContent = "Local engine connected";
        } catch (error) {
            statusDot.classList.remove("online");
            statusDot.classList.add("offline");
            connectionStatus.textContent = "Backend disconnected";
        } finally {
            clearTimeout(timeoutId);
            isCheckingConnection = false;
        }
    }

    /* ------------------------------
       INITIALISE
    ------------------------------ */

    if (conversations.length > 0) {
        currentChatId = conversations[0].id;
        renderMessages();
        renderChatList();
    } else {
        createChat();
    }

    updateModelLabel();
    updateBusyState();
    checkConnection();
    setInterval(checkConnection, 12000);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeApp, { once: true });
} else {
    initializeApp();
}
