# Prompt Manager for macOS

The desktop app requires **macOS Sonoma 14.4 or later**. The universal executable contains Apple Silicon (`arm64`) and Intel (`x86_64`) slices. The app runs the bundled workbench offline with AppKit, the system WebKit framework, and system SQLite. Node.js is required only to build or run the optional MCP server.

## Install and use

Extract `Prompt-Manager-macOS-universal.zip`, move `Prompt Manager.app` to Applications, and launch it. Keep the extracted `mcp/` directory somewhere stable if you use an MCP client. The app has a local ad-hoc signature. Public distribution under an identified developer would require Developer ID signing and notarization.

Use the Edit menu or ⌘X, ⌘C, ⌘V, ⌘A, ⌘Z and ⇧⌘Z in the focused editor. User-clicked HTTP(S) links open in the default browser. The web view loads the packaged workbench with file access restricted to its asset directory. Its content security policy permits GitHub API requests for manual update checks and blocks remote scripts, images and frames.

## Workspace

The app and MCP share `~/Library/Application Support/Prompt Manager/workspace.sqlite3`. Both accept an absolute file path in `PROMPT_MANAGER_DB`. To use a separate workspace, launch the executable directly and set the same variable in your MCP client's environment.

```sh
PROMPT_MANAGER_DB="$HOME/Prompt Work/test.sqlite3" \
  "/Applications/Prompt Manager.app/Contents/MacOS/PromptManager"
```

The host initially creates an empty table. The UI can populate it on first launch. The trusted main document receives `window.promptManagerStore` before the workbench scripts run. Its synchronous `read()` returns a JSON string containing the revision and workspace object, or `{"revision":0,"data":null}` for an empty table. `revision()` reads the current integer. `write(expectedRevision, jsonString)` returns the new revision on success and `-1` for a stale write. Other storage or input failures throw. SQLite compares and writes in one statement with a five-second busy timeout.

If another client changes the workspace during a save, the workbench offers conflict recovery. WebKit keeps the pending local edit in a persistent profile scoped to the database path.

## MCP client

Install **Node.js 22.13.0 or later**. For the server bundled with desktop 0.1.0, open the app once to initialize the workspace. The [standalone MCP package](https://github.com/bighungryfish/Prompt-Manager/releases/download/mcp-v1.1.0/Prompt-Manager-MCP.zip) can initialize the same workspace before you install the app. Point the client's stdio command at the absolute path to Node, and pass the absolute path to the extracted `mcp/build/server.cjs` as its argument. Keep `mcp/skills/` beside `mcp/build/`. To print a config with resolved executable paths, run this from the extracted ZIP directory.

```sh
node mcp/build/server.cjs --print-config
```

## Build from source

The offline build kit includes the Swift sources, web assets, prebuilt MCP server, skills and license notices. Extract it on a Mac with the command-line tools, change to the extracted directory containing `macos/`, and run `bash macos/build.sh`. This produces the same app and release ZIP without an npm install.

On a Mac with Xcode Command Line Tools and a macOS 14.4 or newer SDK, run the following from the repository root. The first two commands prepare the optional server bundle for the complete ZIP and require npm package access on a fresh install. Skip them if the built server and skills are already available.

```sh
npm ci --prefix mcp
npm run build --prefix mcp
bash macos/build.sh
```

The results are `macos/build/Prompt Manager.app` and `macos/build/Prompt-Manager-macOS-universal.zip`. The ZIP contains the app, MCP server, skills, license notices and this README. Set `MCP_PACKAGE_DIR` to package an already-built MCP directory from another location. For a UI-only local build with no Node installation, use `bash macos/build.sh --app-only`.

## Verification

```sh
node --test macos/tests/bridge.test.cjs
bash macos/smoke.sh
```

Run the Mac smoke test in a logged-in graphical session. It extracts the release, checks the signature and both executable slices, and requests the packaged MCP skills over stdio. A test host then opens the extracted workbench in a real WKWebView, checks the bridge at document start, creates a project through the UI, and exercises conflicts against a second SQLite connection. Its workspace is temporary. For a UI-only build, use `bash macos/smoke.sh --app-only`.

For a portable UI check, set `CHROMIUM_BIN` to a local Chrome or Edge executable and run `node --test macos/tests/ui.test.cjs`. It checks migration and a project creation through the JavaScript bridge using an isolated browser profile and an in-memory test transport.

Copy Draft calls the clipboard API directly during the button click. The Edit menu uses standard AppKit responder actions. The macOS workflow enables `PROMPT_MANAGER_TEST_CLIPBOARD=1` on disposable Intel and Apple Silicon runners to click Copy Draft and paste the original text into the page. By default the local smoke test skips this check to preserve the system clipboard. [WebKit clipboard behavior](https://webkit.org/blog/10855/async-clipboard-api/) · [GitHub runner specifications](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)
