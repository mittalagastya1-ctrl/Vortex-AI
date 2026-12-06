"use strict";

/* ============================================================
   VORTEX AI — FRONTEND APPLICATION

   Features:
   - AI chat and conversation history
   - Automatic and manual model selection
   - Image and document attachments
   - Drag and drop uploads
   - Image previews and attachment removal
   - Advanced thinking control
   - Ollama backend connectivity
   - Request cancellation and timeout handling

   Backend:
   GET  /health
   POST /api/chat

   Multipart fields:
   history
   model
   advancedThinking
   files
   ============================================================ */

(() => {
    "use strict";

    const API_URL = String(
        window.VORTEX_CONFIG?.API_URL || "http://localhost:3000"
    ).trim().replace(/\/+$/, "");

    const STORAGE_KEY = "vortex_conversations_v2";
    const LEGACY_STORAGE_KEY = "vortex_conversations";
    const TOKEN_KEY = "vortex_api_token";

    const CHAT_TIMEOUT_MS = 240000;
    const HEALTH_TIMEOUT_MS = 5000;
    const HEALTH_INTERVAL_MS = 15000;

    const MAX_FILES = 5;
    const MAX_FILE_SIZE = 12 * 1024 * 1024;
    const MAX_MESSAGE_LENGTH = 30000;
    const MAX_STORED_CONVERSATIONS = 40;
    const MAX_STORED_MESSAGES_PER_CHAT = 100;

    const ALLOWED_EXTENSIONS = new Set([
        "png", "jpg", "jpeg", "webp",
        "pdf", "docx", "xlsx",
        "txt", "md", "csv", "json",
        "js", "ts", "jsx", "tsx", "py",
        "html", "css", "xml", "yaml", "yml",
        "sql", "log"
    ]);

    const IMAGE_EXTENSIONS = new Set([
        "png", "jpg", "jpeg", "webp"
    ]);

    const MODEL_LABELS = {
        auto: "Auto · Recommended",
        "qwen3:8b": "Qwen3 8B · General",
        "qwen2.5-coder:7b": "Qwen2.5 Coder 7B · Code",
        "qwen2.5vl:7b": "Qwen2.5 VL 7B · Vision"
    };

    const state = {
        conversations: [],
        currentChatId: null,
        activeRequest: null,
        pendingFiles: [],
        connectionCheckRunning: false,
        dragDepth: 0,
        healthTimer: null
    };

    const elements = {};

    /* --------------------------------------------------------
       UTILITIES
    -------------------------------------------------------- */

    function byId(id) {
        return document.getElementById(id);
    }

    function createId() {
        if (window.crypto?.randomUUID) {
            return window.crypto.randomUUID();
        }

        return `vortex-${Date.now()}-${Math.random()
            .toString(16).slice(2)}`;
    }

    function safeLocalStorageGet(key) {
        try {
            return window.localStorage.getItem(key);
        } catch (error) {
            console.warn("Vortex: browser storage unavailable.", error);
            return null;
        }
    }

    function safeLocalStorageSet(key, value) {
        try {
            window.localStorage.setItem(key, value);
            return true;
        } catch (error) {
            console.warn("Vortex: could not save browser data.", error);
            return false;
        }
    }

    function safeLocalStorageRemove(key) {
        try {
            window.localStorage.removeItem(key);
        } catch (error) {
            console.warn("Vortex: could not clear browser storage.", error);
        }
    }

    function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) {
            return "0 B";
        }

        const units = ["B", "KB", "MB", "GB"];

        const unitIndex = Math.min(
            Math.floor(Math.log(bytes) / Math.log(1024)),
            units.length - 1
        );

        const amount = bytes / (1024 ** unitIndex);

        return `${amount.toFixed(
            unitIndex === 0 ? 0 : 1
        )} ${units[unitIndex]}`;
    }

    function getExtension(fileName) {
        const lastDot = String(fileName || "").lastIndexOf(".");

        return lastDot >= 0
            ? fileName.slice(lastDot + 1).toLowerCase()
            : "";
    }

    function getFileMetadata(file) {
        return {
            name: file.name,
            size: file.size,
            type: file.type || "application/octet-stream"
        };
    }

    function getFriendlyModelName(model) {
        if (!model) return "Ollama";

        return MODEL_LABELS[model] || model;
    }

    function getCurrentChat() {
        return state.conversations.find(
            chat => chat.id === state.currentChatId
        ) || null;
    }

    function scrollToBottom() {
        elements.chatArea.scrollTop =
            elements.chatArea.scrollHeight;
    }

    function setConnectionStatus(online, message) {
        elements.statusDot.classList.toggle(
            "online",
            Boolean(online)
        );

        elements.statusDot.classList.toggle(
            "offline",
            !online
        );

        elements.connectionStatus.textContent = message;
    }

    function setModelPill(label) {
        const modelLabel = elements.modelLabel;

        const displayText = label ||
            MODEL_LABELS[elements.modelSelect.value] ||
            elements.modelSelect.value;

        modelLabel.replaceChildren();

        const dot = document.createElement("span");
        dot.className = "model-status-dot";
        dot.setAttribute("aria-hidden", "true");

        const text = document.createElement("span");
        text.textContent = displayText;

        const chevron = document.createElement("span");
        chevron.className = "pill-chevron";
        chevron.textContent = "⌄";
        chevron.setAttribute("aria-hidden", "true");

        modelLabel.append(dot, text, chevron);
    }

    function setBusy(isBusy) {
        elements.sendButton.disabled = Boolean(isBusy);
        elements.attachButton.disabled = Boolean(isBusy);
        elements.modelSelect.disabled = Boolean(isBusy);
        elements.advancedThinking.disabled = Boolean(isBusy);
        elements.messageInput.disabled = Boolean(isBusy);
    }

    function getToken() {
        let token = safeLocalStorageGet(TOKEN_KEY);

        if (!token) {
            token = window.prompt(
                "Enter the Vortex API token from your backend .env file:"
            );

            if (!token || !token.trim()) {
                return "";
            }

            token = token.trim();

            safeLocalStorageSet(TOKEN_KEY, token);
        }

        return String(token).trim();
    }

    function resizeMessageInput() {
        const textarea = elements.messageInput;

        textarea.style.height = "auto";

        textarea.style.height =
            `${Math.min(textarea.scrollHeight, 150)}px`;
    }

    /* --------------------------------------------------------
       CONVERSATION STORAGE
    -------------------------------------------------------- */

    function normaliseMessage(message) {
        if (
            !message ||
            !["user", "assistant"].includes(message.role)
        ) {
            return null;
        }

        if (typeof message.content !== "string") {
            return null;
        }

        const attachments = Array.isArray(message.attachments)
            ? message.attachments
                .filter(file =>
                    file && typeof file.name === "string"
                )
                .map(file => ({
                    name: file.name,
                    size: Number(file.size) || 0,
                    type: typeof file.type === "string"
                        ? file.type
                        : ""
                }))
            : [];

        return {
            role: message.role,
            content: message.content.slice(0, MAX_MESSAGE_LENGTH),
            attachments,

            model: typeof message.model === "string"
                ? message.model
                : "",

            modelReason: typeof message.modelReason === "string"
                ? message.modelReason
                : "",

            thinkingRequested: Boolean(message.thinkingRequested),
            thinkingApplied: Boolean(message.thinkingApplied)
        };
    }

    function normaliseConversation(chat) {
        if (
            !chat ||
            typeof chat.id !== "string" ||
            !Array.isArray(chat.messages)
        ) {
            return null;
        }

        return {
            id: chat.id,

            title: typeof chat.title === "string"
                ? chat.title
                : "New conversation",

            messages: chat.messages
                .map(normaliseMessage)
                .filter(Boolean)
                .slice(-MAX_STORED_MESSAGES_PER_CHAT)
        };
    }

    function loadConversations() {
        let raw = safeLocalStorageGet(STORAGE_KEY);

        if (!raw) {
            raw = safeLocalStorageGet(LEGACY_STORAGE_KEY);
        }

        if (!raw) return [];

        try {
            const parsed = JSON.parse(raw);

            if (!Array.isArray(parsed)) return [];

            return parsed
                .map(normaliseConversation)
                .filter(Boolean)
                .slice(0, MAX_STORED_CONVERSATIONS);

        } catch (error) {
            console.warn(
                "Vortex: conversation history could not be read.",
                error
            );

            return [];
        }
    }

    function saveConversations() {
        state.conversations = state.conversations
            .slice(0, MAX_STORED_CONVERSATIONS)
            .map(chat => ({
                ...chat,
                messages: chat.messages.slice(
                    -MAX_STORED_MESSAGES_PER_CHAT
                )
            }));

        const saved = safeLocalStorageSet(
            STORAGE_KEY,
            JSON.stringify(state.conversations)
        );

        if (saved) {
            safeLocalStorageRemove(LEGACY_STORAGE_KEY);
        }
    }

    function createChat() {
        const chat = {
            id: createId(),
            title: "New conversation",
            messages: []
        };

        state.conversations.unshift(chat);
        state.currentChatId = chat.id;

        saveConversations();
        renderMessages();
        renderChatList();
        setModelPill();
    }

    /* --------------------------------------------------------
       SIDEBAR AND CONVERSATION HISTORY
    -------------------------------------------------------- */

    function renderChatList() {
        const chatList = elements.chatList;

        chatList.replaceChildren();

        elements.historyCount.textContent =
            String(state.conversations.length);

        state.conversations.forEach(chat => {
            const row = document.createElement("div");

            row.className = "chat-row";

            if (chat.id === state.currentChatId) {
                row.classList.add("active-row");
            }

            const openButton = document.createElement("button");

            openButton.type = "button";
            openButton.className = "chat-item";
            openButton.textContent = chat.title;
            openButton.title = chat.title;

            openButton.setAttribute(
                "aria-current",
                chat.id === state.currentChatId
                    ? "true"
                    : "false"
            );

            openButton.addEventListener("click", () => {
                state.currentChatId = chat.id;

                renderMessages();
                renderChatList();
            });

            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.className = "delete-chat";
            deleteButton.textContent = "×";
            deleteButton.title = "Delete conversation";

            deleteButton.setAttribute(
                "aria-label",
                `Delete conversation: ${chat.title}`
            );

            deleteButton.addEventListener("click", event => {
                event.preventDefault();
                event.stopPropagation();

                if (!window.confirm(`Delete “${chat.title}”?`)) {
                    return;
                }

                cancelRequestForChat(chat.id);

                state.conversations =
                    state.conversations.filter(
                        item => item.id !== chat.id
                    );

                if (state.currentChatId === chat.id) {
                    state.currentChatId =
                        state.conversations[0]?.id || null;
                }

                if (state.conversations.length === 0) {
                    createChat();
                } else {
                    saveConversations();
                    renderMessages();
                    renderChatList();
                }

                setBusy(Boolean(state.activeRequest));
            });

            row.append(openButton, deleteButton);

            chatList.appendChild(row);
        });
    }

    function cancelRequestForChat(chatId) {
        const request = state.activeRequest;

        if (!request || request.chatId !== chatId) {
            return;
        }

        state.activeRequest = null;

        request.controller.abort();

        setBusy(false);
    }

    /* --------------------------------------------------------
       MESSAGE RENDERING
    -------------------------------------------------------- */

    function renderAttachmentBadges(container, attachments) {
        if (
            !Array.isArray(attachments) ||
            attachments.length === 0
        ) {
            return;
        }

        const group = document.createElement("div");

        group.className = "message-attachments";

        attachments.forEach(file => {
            const badge = document.createElement("div");

            badge.className = "message-attachment";

            const icon = document.createElement("span");

            icon.className = "attachment-message-icon";

            icon.textContent =
                file.type?.startsWith("image/") ||
                IMAGE_EXTENSIONS.has(getExtension(file.name))
                    ? "▧"
                    : "▤";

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

    function addMessageToScreen(message) {
        const wrapper = document.createElement("article");

        wrapper.className = `message ${message.role}`;

        const avatar = document.createElement("div");

        avatar.className = "message-avatar";

        avatar.textContent =
            message.role === "user" ? "U" : "V";

        avatar.setAttribute("aria-hidden", "true");

        const content = document.createElement("div");

        content.className = "message-content";

        const name = document.createElement("div");

        name.className = "message-name";

        name.textContent =
            message.role === "user" ? "You" : "Vortex";

        const text = document.createElement("div");

        text.className = "message-text";

        // Use textContent so model output cannot inject HTML into the page.
        text.textContent = message.content;

        content.append(name, text);

        renderAttachmentBadges(
            content,
            message.attachments
        );

        if (message.role === "assistant" && message.model) {
            const meta = document.createElement("div");

            meta.className = "message-meta";

            const details = [
                `Model: ${getFriendlyModelName(message.model)}`
            ];

            if (message.modelReason) {
                details.push(message.modelReason);
            }

            if (message.thinkingApplied) {
                details.push("Advanced thinking applied");
            } else if (message.thinkingRequested) {
                details.push(
                    "Advanced thinking is not supported by this model"
                );
            }

            meta.textContent = details.join(" · ");

            content.appendChild(meta);
        }

        wrapper.append(avatar, content);

        elements.messages.appendChild(wrapper);
    }

    function renderTypingIndicator() {
        const typing = document.createElement("div");

        typing.className = "typing";

        typing.setAttribute("role", "status");

        typing.setAttribute(
            "aria-label",
            "Vortex is processing your request"
        );

        const dots = document.createElement("span");

        dots.className = "typing-dots";

        dots.innerHTML =
            "<span></span><span></span><span></span>";

        const label = document.createElement("span");

        label.textContent =
            "Vortex is reviewing your message...";

        typing.append(dots, label);

        elements.messages.appendChild(typing);
    }

    function renderMessages() {
        const { messages, welcome } = elements;

        messages.replaceChildren();

        const chat = getCurrentChat();

        const hasMessages = Boolean(
            chat && chat.messages.length > 0
        );

        welcome.hidden = hasMessages;

        welcome.style.display = hasMessages ? "none" : "";

        if (!chat) return;

        chat.messages.forEach(addMessageToScreen);

        if (state.activeRequest?.chatId === chat.id) {
            renderTypingIndicator();
        }

        scrollToBottom();
    }

    function addErrorMessage(chat, text) {
        chat.messages.push({
            role: "assistant",
            content: text,
            attachments: [],
            model: "",
            modelReason: "",
            thinkingRequested: false,
            thinkingApplied: false
        });

        saveConversations();

        if (state.currentChatId === chat.id) {
            renderMessages();
        }

        renderChatList();
    }

    /* --------------------------------------------------------
       ATTACHMENTS
    -------------------------------------------------------- */

    function revokePreview(item) {
        if (item?.previewUrl) {
            URL.revokeObjectURL(item.previewUrl);
        }
    }

    function clearPendingFiles() {
        state.pendingFiles.forEach(revokePreview);

        state.pendingFiles = [];

        elements.fileInput.value = "";

        renderAttachmentPreview();
    }

    function renderAttachmentPreview() {
        const preview = elements.attachmentPreview;

        preview.replaceChildren();

        preview.hidden = state.pendingFiles.length === 0;

        state.pendingFiles.forEach(item => {
            const file = item.file;

            const card = document.createElement("div");

            card.className = "attachment-card";

            if (IMAGE_EXTENSIONS.has(getExtension(file.name))) {
                const image = document.createElement("img");

                image.className = "attachment-thumb";
                image.src = item.previewUrl;
                image.alt = `Preview of ${file.name}`;

                card.appendChild(image);
            } else {
                const icon = document.createElement("div");

                icon.className = "attachment-file-icon";

                icon.textContent =
                    getExtension(file.name).slice(0, 5) || "FILE";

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

            remove.setAttribute(
                "aria-label",
                `Remove ${file.name}`
            );

            remove.addEventListener("click", () => {
                state.pendingFiles =
                    state.pendingFiles.filter(
                        candidate => candidate.id !== item.id
                    );

                revokePreview(item);

                renderAttachmentPreview();
            });

            card.append(details, remove);

            preview.appendChild(card);
        });
    }

    function addFiles(fileList) {
        const incoming = Array.from(fileList || []);

        if (incoming.length === 0) return;

        for (const file of incoming) {
            if (state.pendingFiles.length >= MAX_FILES) {
                window.alert(
                    `You can attach up to ${MAX_FILES} files per message.`
                );

                break;
            }

            const extension = getExtension(file.name);

            if (!ALLOWED_EXTENSIONS.has(extension)) {
                window.alert(
                    `“${file.name}” is not a supported file type.\n\n` +
                    "Supported formats: PNG, JPG, WEBP, PDF, DOCX, XLSX, TXT, MD, CSV, JSON and common code files."
                );

                continue;
            }

            if (file.size > MAX_FILE_SIZE) {
                window.alert(
                    `“${file.name}” is larger than the 12 MB per-file limit.`
                );

                continue;
            }

            if (file.size === 0) {
                window.alert(
                    `“${file.name}” is empty and cannot be attached.`
                );

                continue;
            }

            const duplicate = state.pendingFiles.some(item =>
                item.file.name === file.name &&
                item.file.size === file.size &&
                item.file.lastModified === file.lastModified
            );

            if (duplicate) continue;

            state.pendingFiles.push({
                id: createId(),
                file,
                previewUrl: URL.createObjectURL(file)
            });
        }

        renderAttachmentPreview();
    }

    /* --------------------------------------------------------
       API REQUEST HELPERS
    -------------------------------------------------------- */

    async function readJsonResponse(response) {
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            if (response.status === 401) {
                safeLocalStorageRemove(TOKEN_KEY);

                throw new Error(
                    "The API token was rejected. Send your next message to enter the correct token."
                );
            }

            throw new Error(
                data.error ||
                `The Vortex backend returned HTTP ${response.status}.`
            );
        }

        return data;
    }

    function makeChatHistory(chat) {
        return chat.messages.map(message => ({
            role: message.role,
            content: message.content
        }));
    }

    function buildChatFormData(chat, files) {
        const formData = new FormData();

        formData.append(
            "history",
            JSON.stringify(makeChatHistory(chat))
        );

        formData.append(
            "model",
            elements.modelSelect.value || "auto"
        );

        formData.append(
            "advancedThinking",
            String(elements.advancedThinking.checked)
        );

        files.forEach(file => {
            formData.append("files", file, file.name);
        });

        return formData;
    }

    function getRequestErrorMessage(error, request) {
        if (request.timedOut) {
            return "This request took too long. Try fewer files, a smaller file, or a shorter prompt.";
        }

        if (error?.name === "AbortError") {
            return "The request was cancelled.";
        }

        if (error instanceof TypeError) {
            return (
                `Could not reach the Vortex backend at ${API_URL}. ` +
                "Check that the backend is running and that CORS_ORIGINS includes this website's address."
            );
        }

        return error?.message ||
            "An unexpected error occurred while contacting Vortex.";
    }

    /* --------------------------------------------------------
       SEND MESSAGE
    -------------------------------------------------------- */

    async function sendMessage() {
        if (state.activeRequest) return;

        const text = elements.messageInput.value.trim();

        const filesToSend =
            state.pendingFiles.map(item => item.file);

        if (!text && filesToSend.length === 0) return;

        const token = getToken();

        if (!token) return;

        if (!getCurrentChat()) {
            createChat();
        }

        const chat = getCurrentChat();

        if (!chat) return;

        const prompt = text ||
            "Please inspect the attached file(s) and explain their contents.";

        const attachmentMetadata =
            filesToSend.map(getFileMetadata);

        chat.messages.push({
            role: "user",
            content: prompt,
            attachments: attachmentMetadata,
            model: "",
            modelReason: "",
            thinkingRequested: false,
            thinkingApplied: false
        });

        if (chat.title === "New conversation") {
            chat.title = (
                text ||
                attachmentMetadata[0]?.name ||
                "Attachment analysis"
            )
                .replace(/\s+/g, " ")
                .slice(0, 36);
        }

        elements.messageInput.value = "";

        resizeMessageInput();

        const formData = buildChatFormData(
            chat,
            filesToSend
        );

        clearPendingFiles();

        const request = {
            chatId: chat.id,
            controller: new AbortController(),
            timedOut: false
        };

        state.activeRequest = request;

        setBusy(true);

        saveConversations();

        renderMessages();

        renderChatList();

        const timeoutId = window.setTimeout(() => {
            request.timedOut = true;
            request.controller.abort();
        }, CHAT_TIMEOUT_MS);

        try {
            const response = await fetch(
                `${API_URL}/api/chat`,
                {
                    method: "POST",

                    headers: {
                        Authorization: `Bearer ${token}`
                    },

                    body: formData,

                    signal: request.controller.signal
                }
            );

            const data = await readJsonResponse(response);

            if (state.activeRequest !== request) return;

            if (
                typeof data.reply !== "string" ||
                !data.reply.trim()
            ) {
                throw new Error(
                    "Ollama returned an empty response. Check that the selected model is installed and working."
                );
            }

            chat.messages.push({
                role: "assistant",
                content: data.reply,
                attachments: [],

                model: typeof data.model === "string"
                    ? data.model
                    : "Ollama",

                modelReason: typeof data.modelReason === "string"
                    ? data.modelReason
                    : "",

                thinkingRequested: Boolean(data.thinkingRequested),
                thinkingApplied: Boolean(data.thinkingApplied)
            });

            setModelPill(
                getFriendlyModelName(data.model || "Ollama")
            );

            saveConversations();

        } catch (error) {
            if (state.activeRequest !== request) return;

            console.error("Vortex request failed:", error);

            addErrorMessage(
                chat,
                getRequestErrorMessage(error, request)
            );

        } finally {
            window.clearTimeout(timeoutId);

            if (state.activeRequest === request) {
                state.activeRequest = null;

                setBusy(false);

                if (state.currentChatId === chat.id) {
                    renderMessages();
                }

                renderChatList();
            }
        }
    }

    /* --------------------------------------------------------
       BACKEND CONNECTION
    -------------------------------------------------------- */

    async function checkConnection() {
        if (state.connectionCheckRunning) return;

        state.connectionCheckRunning = true;

        const controller = new AbortController();

        const timeoutId = window.setTimeout(
            () => controller.abort(),
            HEALTH_TIMEOUT_MS
        );

        try {
            const response = await fetch(
                `${API_URL}/health`,
                {
                    method: "GET",
                    cache: "no-store",
                    signal: controller.signal
                }
            );

            const data = await response.json().catch(() => ({}));

            if (
                !response.ok ||
                data.ollamaConnected !== true
            ) {
                throw new Error(
                    data.error || "Ollama is unavailable."
                );
            }

            setConnectionStatus(
                true,
                "Local engine connected"
            );

        } catch (error) {
            setConnectionStatus(
                false,
                "Backend disconnected"
            );

        } finally {
            window.clearTimeout(timeoutId);

            state.connectionCheckRunning = false;
        }
    }

    /* --------------------------------------------------------
       EVENT LISTENERS
    -------------------------------------------------------- */

    function bindEvents() {

        elements.newChat.addEventListener("click", () => {
            createChat();
            elements.messageInput.focus();
        });

        elements.clearChat.addEventListener("click", () => {
            const chat = getCurrentChat();

            if (!chat) return;

            cancelRequestForChat(chat.id);

            chat.messages = [];

            chat.title = "New conversation";

            saveConversations();

            renderMessages();

            renderChatList();

            setModelPill();
        });

        elements.sendButton.addEventListener(
            "click",
            sendMessage
        );

        elements.messageInput.addEventListener(
            "keydown",
            event => {
                if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.isComposing
                ) {
                    event.preventDefault();
                    sendMessage();
                }
            }
        );

        elements.messageInput.addEventListener(
            "input",
            resizeMessageInput
        );

        elements.attachButton.addEventListener("click", () => {
            if (!state.activeRequest) {
                elements.fileInput.click();
            }
        });

        elements.fileInput.addEventListener("change", () => {
            addFiles(elements.fileInput.files);

            elements.fileInput.value = "";
        });

        /* Drag and drop */

        elements.dropZone.addEventListener(
            "dragenter",
            event => {
                event.preventDefault();
                event.stopPropagation();

                state.dragDepth += 1;

                elements.dropZone.classList.add("drag-over");
            }
        );

        elements.dropZone.addEventListener(
            "dragover",
            event => {
                event.preventDefault();
                event.stopPropagation();

                if (event.dataTransfer) {
                    event.dataTransfer.dropEffect = "copy";
                }

                elements.dropZone.classList.add("drag-over");
            }
        );

        elements.dropZone.addEventListener(
            "dragleave",
            event => {
                event.preventDefault();
                event.stopPropagation();

                state.dragDepth = Math.max(
                    0,
                    state.dragDepth - 1
                );

                if (state.dragDepth === 0) {
                    elements.dropZone.classList.remove("drag-over");
                }
            }
        );

        elements.dropZone.addEventListener(
            "drop",
            event => {
                event.preventDefault();
                event.stopPropagation();

                state.dragDepth = 0;

                elements.dropZone.classList.remove("drag-over");

                if (!state.activeRequest) {
                    addFiles(event.dataTransfer?.files);
                }
            }
        );

        /* Manual model selection */

        elements.modelSelect.addEventListener(
            "change",
            () => setModelPill()
        );

        /* Welcome screen suggestions */

        document.querySelectorAll(".suggestion-card").forEach(
            button => {
                button.addEventListener("click", () => {
                    if (state.activeRequest) return;

                    elements.messageInput.value =
                        button.dataset.prompt || "";

                    resizeMessageInput();

                    sendMessage();
                });
            }
        );

        /* Ctrl + K / Cmd + K = New chat */

        document.addEventListener("keydown", event => {
            const isMac = /Mac|iPhone|iPad|iPod/i.test(
                navigator.platform || ""
            );

            const modifierPressed = isMac
                ? event.metaKey
                : event.ctrlKey;

            if (
                modifierPressed &&
                event.key.toLowerCase() === "k"
            ) {
                event.preventDefault();

                createChat();

                elements.messageInput.focus();
            }
        });

        /* Release image preview URLs when leaving page */

        window.addEventListener("beforeunload", () => {
            state.pendingFiles.forEach(revokePreview);
        });

        /* Recheck local backend when returning to page */

        document.addEventListener(
            "visibilitychange",
            () => {
                if (!document.hidden) {
                    checkConnection();
                }
            }
        );
    }

    /* --------------------------------------------------------
       INITIALISATION
    -------------------------------------------------------- */

    function initialise() {
        const requiredIds = [
            "messageInput",
            "sendButton",
            "messages",
            "welcome",
            "chatList",
            "statusDot",
            "connectionStatus",
            "chatArea",
            "newChat",
            "clearChat",
            "fileInput",
            "attachButton",
            "attachmentPreview",
            "modelSelect",
            "advancedThinking",
            "modelLabel",
            "dropZone",
            "historyCount"
        ];

        for (const id of requiredIds) {
            const element = byId(id);

            if (!element) {
                console.error(
                    `Vortex: required element #${id} is missing from index.html.`
                );

                return;
            }

            elements[id] = element;
        }

        state.conversations = loadConversations();

        bindEvents();

        if (state.conversations.length > 0) {
            state.currentChatId =
                state.conversations[0].id;

            renderMessages();

            renderChatList();

        } else {
            createChat();
        }

        setModelPill();

        setBusy(false);

        setConnectionStatus(
            false,
            "Checking local engine..."
        );

        checkConnection();

        state.healthTimer = window.setInterval(
            () => {
                if (!document.hidden) {
                    checkConnection();
                }
            },
            HEALTH_INTERVAL_MS
        );
    }

    if (document.readyState === "loading") {
        document.addEventListener(
            "DOMContentLoaded",
            initialise,
            { once: true }
        );
    } else {
        initialise();
    }

})();
