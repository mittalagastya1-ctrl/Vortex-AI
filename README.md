# Vortex AI — local Ollama edition

This update adds file/image attachments, attachment removal before sending, automatic model routing, a manual model selector, and an Advanced thinking option.

## What is supported

- Images: PNG, JPG/JPEG, WEBP. Image bytes are sent to `qwen2.5vl:7b` through Ollama's chat API.
- Documents: PDF, DOCX, XLSX. The backend extracts their text and includes it in the prompt.
- Text/code: TXT, MD, CSV, JSON, JS, TS, JSX, TSX, PY, HTML, CSS, XML, YAML, YML, SQL, LOG.
- Up to 5 files per message, maximum 12 MB each. Extracted document text is capped to protect memory and context size.
- Scanned/image-only PDFs are not OCR'd. Attach the page as an image or OCR the PDF before upload.
- Old `.doc`, `.ppt`, `.pptx`, ZIP archives, executables, and arbitrary binary files are not supported by this version.

## Model selection

- Auto + image attached → `qwen2.5vl:7b`
- Auto + code-related request/code file → `qwen2.5-coder:7b`
- Auto + general request → `qwen3:8b`
- A manual model choice is respected for text-only requests. Image attachments always use the configured vision model so they are actually interpreted.
- Advanced thinking asks Ollama to enable the model's thinking control when `/api/show` says the model supports it. The backend never sends the model's separate `thinking` trace to the browser. If the model does not advertise that control, the UI still requests a careful answer, but Ollama thinking is not marked as enabled.

## 1. Keep your frontend files together

Copy `index.html`, `style.css`, `script.js`, and `config.js` into the folder served by GitHub Pages (usually the repository root or `/docs`). Replace your old versions.

`config.js` uses `http://localhost:3000` by default. Do not put your API token in `config.js`, HTML, JavaScript, or any public GitHub file.

## 2. Set up the local backend

Put `server.js`, `package.json`, and `.env.example` in a separate private/local backend folder on the PC that runs Ollama. In PowerShell, inside that folder:

```powershell
npm install
Copy-Item .env.example .env
```

Open `.env` and replace `VORTEX_API_TOKEN` with a random secret of at least 32 characters. For example, create one in PowerShell:

```powershell
[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

Copy the generated value into `.env`. Do not upload `.env` to GitHub. Add `.env` to `.gitignore`:

```text
.env
node_modules/
```

If your GitHub Pages address is `https://YOUR-USERNAME.github.io`, include that exact origin in `CORS_ORIGINS` in `.env`, separated by commas. For local development, keep `http://localhost:5500` and/or `http://127.0.0.1:5500`.

## 3. Confirm your models and start services

Check the installed models:

```powershell
ollama list
```

Make sure the listed tags include:

```text
qwen3:8b
qwen2.5-coder:7b
qwen2.5vl:7b
```

Pull any missing model with `ollama pull MODEL_TAG`. Then start Ollama (normally the Windows Ollama app keeps it running) and start the backend:

```powershell
npm start
```

The terminal should show `Vortex backend running at http://127.0.0.1:3000`.

## 4. Open the site and authenticate

Open the GitHub Pages website on the same PC where Ollama and the Vortex backend are running. When you send your first message, paste the `VORTEX_API_TOKEN` value from the local `.env` file into the prompt.

The browser stores this token in its local storage for convenience. Clearing site data removes it. If you change the token, clear the `vortex_api_token` local-storage value or refresh and enter the new one after a 401 response.

## Important hosting limitation

GitHub Pages only hosts static frontend files. Ollama and this backend run on your own PC. When someone else opens your public GitHub Pages URL, `localhost` means **their** computer, not yours. They will not be able to use your local models unless they separately install/run the backend and Ollama on their own device, or you deploy a properly secured backend on a server they can access.

This backend binds to `127.0.0.1` intentionally and is not designed to be exposed directly to the public internet. Do not change it to `0.0.0.0` or forward port 3000 on your router for a public site. For an actual multi-user public AI website, deploy a secured server-side API with authentication, rate limits, per-user quotas, and private model hosting.

## File access and deletion

The AI can read the files attached to a message. Users can remove queued attachments with the `×` control before sending. The model cannot browse, edit, create, or delete arbitrary files on your computer. That is deliberate: filesystem access should be added later only through an explicit, restricted project workspace with user approval for writes/deletes.
