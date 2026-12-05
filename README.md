# Fólio

Leitor de livros e fanfics **offline-first** com modo escritor e perfil social. Protótipo funcional em PWA (HTML, CSS e JavaScript puros, dados em IndexedDB).

## Funcionalidades

- **Estante offline**: adiciona livros `.txt`/`.md`, lê com progresso salvo, troca de capítulo e ajuste de fonte.
- **Modo escritor**: cria obras, capítulos, salva rascunhos e publica no perfil.
- **Perfil social**: foto, banner, bio, seguir/seguidores, posts e curtidas.
- **GitHub**: importa livros de um repositório e envia suas obras como `.txt` (via API, com token).
- **Tema** claro/escuro e instalação como app (PWA).

## Rodar localmente

Basta servir a pasta com qualquer servidor estático:

```bash
python3 -m http.server 5173
```

Depois abra `http://localhost:5173`.

## Estrutura

- `index.html` — estrutura e navegação
- `styles.css` — tema "white premium"
- `app.js` — estado, IndexedDB, leitor, escritor, perfil e GitHub
- `sw.js` / `manifest.json` — suporte offline e instalação

## Próximos passos

- Suporte a EPUB
- Backend/sincronização online
- Empacotar como APK (Capacitor)
