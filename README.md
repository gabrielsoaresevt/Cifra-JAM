# Cifra JAM

Aplicação web estática (HTML, CSS e JavaScript puro) para editar, organizar, transpor e tocar cifras musicais ao vivo com exportação limpa para PDF A4 e suporte offline (PWA).

## Funcionalidades
- **Início / Catálogo:** busca em tempo real por título, artista ou tom, cards com acesso direto ao Modo Tocar, edição, duplicação e exclusão com confirmação.
- **Modo Tocar (Palco):** transposição em tempo real (`−½` / `+½` e seletor direto dos 12 tons), restauração do tom original, controle de fonte (`A-`/`A+`), rolagem automática suave, dicionário de acordes SVG e impressão A4 no tom selecionado.
- **Editor de Cifras:** edição monoespaçada lado a lado com pré-visualização A4 em tempo real (e modo tela cheia com abas no celular), exportação para PDF com nome automático (`Cifra JAM - [Título] - Tom [Tom]`) e persistência completa no `localStorage`.
- **Setlists, Favoritos e Artistas:** organização de repertórios com navegação sequencial no Modo Tocar.
- **Transferência rápida entre dispositivos:** envio de cifra individual ou sincronização de catálogo via QR Code / link comprimido (`#sync=...`).

## Estrutura de pastas
```text
/
├── index.html                      # Aplicação principal (SPA)
├── manifest.json                   # Manifesto PWA
├── sw.js                           # Service Worker offline
├── data/
│   └── cifras.json                 # Catálogo inicial
├── assets/
│   ├── css/
│   │   └── interface.css
│   ├── js/
│   │   ├── jspdf.umd.min.js
│   │   ├── fonts.js
│   │   ├── store.js
│   │   ├── modal-utils.js
│   │   ├── modals.js
│   │   └── app.js
│   └── img/
│       ├── icon.svg
│       ├── icon-192.png
│       └── icon-512.png
├── .gitignore
├── AGENTS.md
└── README.md
```

## Como executar localmente
Na raiz do repositório, inicie um servidor HTTP estático simples:

```powershell
python -m http.server 8000
```

Depois acesse no navegador:
- `http://localhost:8000`

## Deploy no GitHub Pages
Este projeto é publicado diretamente pelo **GitHub Pages tradicional** a partir da raiz do repositório:

1. No GitHub, acesse **Settings → Pages**.
2. Em **Build and deployment → Source**, selecione **Deploy from a branch**.
3. Escolha a branch **`main`** e a pasta **`/ (root)`**, depois clique em **Save**.
4. A cada push na branch `main`, o site será atualizado automaticamente na URL do GitHub Pages.
