# Contributing

```powershell
npm install
npm start
npm run check
```

- Plain JavaScript with JSDoc types; `npm run check` (tsc and unit tests) must pass.
- Pure logic goes in its own module with a unit test in `test/`. Anything that needs Electron is covered by `npm run e2e`, run against a throwaway profile (`KEIRO_DATA_DIR`, see `CLAUDE.md`).
- Read the Rules in `CLAUDE.md` before touching agents, tabs, passwords or the Settings tab.
- UI stays plain: no taglines or helper text, colours only from theme variables, icons from Lucide (`node scripts/icons.mjs`).
- One change per pull request, with what you tested.
