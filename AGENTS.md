# AGENTS.md — Cifra JAM

## Natureza do projeto
- **Aplicação 100% estática** em HTML, CSS e JavaScript puro (sem backend, PHP, banco de dados, API, autenticação, Node.js, npm ou bundlers/frameworks).
- Não criar pastas `api/`, `src/`, `public/`, arquivos `.php`, `.sql`, `Dockerfile`, `.env` ou `package.json`.
- Persistência feita exclusivamente no navegador via `localStorage` (cifras, favoritos, tons preferidos, setlists, rascunho do editor e preferências) e `IndexedDB` opcional para vínculo de pasta local (File System Access API).

## Estrutura de pastas (raiz estática para GitHub Pages)
```text
/
├── index.html                      # SPA principal do Cifra JAM (único index.html)
├── manifest.json                   # Manifesto PWA
├── sw.js                           # Service Worker para cache offline
├── data/
│   └── cifras.json                 # Catálogo inicial estático de cifras
├── assets/
│   ├── css/
│   │   └── interface.css           # Design system, temas Claro/Escuro, responsivo e @media print
│   ├── js/
│   │   ├── jspdf.umd.min.js        # Geração offline de PDF A4
│   │   ├── fonts.js                # Fontes embutidas (Calibri / Courier New) para jsPDF
│   │   ├── store.js                # Camada única async de dados (localStorage + data/cifras.json)
│   │   ├── modal-utils.js          # Utilitários de modais, toasts, confirmação e ícones SVG
│   │   ├── modals.js               # Modais (Catálogo, Setlists, Dicionário de Acordes, QR Code)
│   │   └── app.js                  # Controlador SPA, parser/transpositor de acordes e telas
│   └── img/
│       ├── icon.svg
│       ├── icon-192.png
│       └── icon-512.png
├── .gitignore
├── AGENTS.md
└── README.md
```

## Convenções de código e manutenção
- **Único `index.html` na raiz:** manter apenas `index.html` na raiz do repositório, compatível diretamente com GitHub Pages (`Deploy from a branch` → `main` / `(root)`) e teste local (`python -m http.server 8000`).
- **Caminhos relativos à raiz:** todos os caminhos dentro de `index.html`, `manifest.json`, `sw.js` e `assets/js/*.js` devem resolver a partir da raiz `./` (ex.: `assets/css/...`, `assets/js/...`, `assets/img/...`, `data/cifras.json`, `manifest.json`, `sw.js`). Em `assets/css/*.css`, referências locais devem subir um nível (`../img/...`).
- **Ordem dos scripts:** manter a ordem de carregamento em `index.html`: `jspdf.umd.min.js`, `fonts.js`, CDNs (`lz-string`, `qrious`), `store.js`, `modal-utils.js`, `modals.js`, `app.js`.
- **Compatibilidade de dados:** não renomear chaves existentes do `localStorage` (`cifra_jam_*_v1`) ou do `IndexedDB` (`cifraJam`) sem migração segura.
- **Modais:** nunca usar `window.alert()` ou `window.confirm()`; usar `ModalUtils.showToast` e `ModalUtils.confirmDialog`.
- **Service Worker:** sempre incrementar `CACHE_NAME` em `sw.js` quando alterar arquivos cacheados em `CORE_ASSETS`.

## Padrão de commits (Conventional Commits)
Use mensagens no formato `<tipo>(<escopo>): <descrição curta>` com um único escopo por commit:
- `feat(...)`: nova funcionalidade
- `fix(...)`: correção de bug
- `refactor(...)`: refatoração sem alteração funcional
- `style(...)`: ajustes visuais/CSS
- `docs(...)`: documentação
- `chore(...)`: manutenção geral
