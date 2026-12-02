# Environment

This project is developed on **Windows 11** with **PowerShell 7** and on **macOS** with **zsh**. Use the shell of the OS you are running on: PowerShell syntax on Windows, POSIX syntax on macOS. Development stays native on both: no WSL.

npm scripts and files under `scripts/` must run on both OSes: branch on `process.platform` inside a TypeScript script rather than writing OS-specific shell into `package.json`. The one exception is `build:mac`, which only ever runs on macOS.

# Code conventions

Type/interface definitions live in a sibling `*.models.ts` file next to the module that uses them, not inline in the implementation file.

Write all code in **TypeScript**, compiled/run as **ESM** (`"type": "module"`, `import`/`export`). Do not use CommonJS (`require`, `module.exports`) or plain `.js` source files — including in throwaway/scratch scripts run via `node -e`.
