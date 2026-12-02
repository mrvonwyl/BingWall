# Environment

This project is developed on **Windows 11** using **PowerShell 7** exclusively. There is **no Bash** available in this environment — do not suggest or use Bash/POSIX shell syntax (e.g. `ln -s`, `chmod`, `grep`, `export VAR=`, `&&`-chained Unix commands assuming Unix tools, heredocs, etc.). Use PowerShell equivalents instead.

This also means: no WSL. Do not suggest moving development or execution into WSL.

# Code conventions

Type/interface definitions live in a sibling `*.models.ts` file next to the module that uses them, not inline in the implementation file.

Write all code in **TypeScript**, compiled/run as **ESM** (`"type": "module"`, `import`/`export`). Do not use CommonJS (`require`, `module.exports`) or plain `.js` source files — including in throwaway/scratch scripts run via `node -e`.
