# TerraCraft Ultra 🌊🌋

Sandbox voxel 3D realista inspirado em Minecraft, construído em **TypeScript + Three.js + GLSL Custom Shaders**, com **física real de conservação de volume para água e lava**, iluminação atmosférica solar/lunar, texturas PBR procedurais 128×128 e controles nativos para **Mobile Touch** e **Desktop**.

👉 **Jogue online no navegador (GitHub Pages):** `https://pedrinfnf.github.io/terracraft-ultra/`

---

## ✨ Principais Recursos

### 💧 Física Real de Água (Conservação de Volume + Pressão Hidrostática)
- **Conservação estrita de massa (`0..255` por voxel)**: a água não nasce infinitamente do nada — ela cai por gravidade, espalha-se lateralmente por gradiente de altura e **esvazia lagos de verdade** quando você escava um túnel ou explode uma represa.
- **Pressão hidrostática**: colunas de água profundas empurram a saída de rupturas em represas com jato acelerado.
- **Superfícies suaves contínuas**: malha interpolada por vértice (sem degraus cúbicos rígidos) com cortinas verticais de cachoeira.
- **Shader GLSL Ultra-Realista**: ondas Gerstner advectadas pelo vetor real de velocidade (`aFlow`), reflexão Fresnel física do céu/sol, absorção de profundidade Beer-Lambert (turquesa raso → azul oceânico profundo), cáusticas animadas subaquáticas e **espuma branca automática** em cachoeiras, corredeiras e margens.
- **Física no jogador**: empuxo de Arquimedes, nado realista, correnteza que empurra o jogador rio abaixo e névoa/áudio abafado subaquático.

### 🌋 Física Real de Lava & Termodinâmica
- **Viscosidade dependente de temperatura (`lavaTemp`)**: lava recém-erupcionada a `1250°C` flui incandescente; ao se espalhar fina e exposta ao ar, resfria gradualmente, ficando mais espessa e formando frentes viscosas.
- **Shader Blackbody de Magma**: convecção com domain-warping advectada pela velocidade real do fluxo, placas de crosta basáltica escura rachando sobre fissuras incandescentes (vermelho → laranja → branco-amarelado).
- **Reação termodinâmica Água + Lava**: quando água encontra lava, o magma solidifica em **Obsidiana Vítrea** (lava profunda/quente), **Basalto Vulcânico** ou **Pedregulho**, evaporando parte da água em **nuvens de vapor fervente**, faíscas incandescentes e chiado sonoro procedural!
- **Luzes dinâmicas tremeluzentes** iluminando penhascos e cavernas ao redor dos rios de lava.

### 🏔️ Mundo Procedural PBR + Iluminação Atmosférica
- **Mirante de Spawn cinematográfico**: nasce de frente para um **lago alpino com cachoeira natural** à esquerda e um **vulcão ativo com cascata de lava** à direita — pronto para detonar a crista divisória com TNT ou abrir canais!
- **Atlas PBR Procedural 1024×512 (128×128 por bloco)**: gera mapas sincronizados de **Albedo, Normal Map (Sobel), Roughness e Emissive** em tempo real, zero assets externos.
- **Oclusão Ambiental (AO) suave por vértice** com triangulação anisotrópica + escurecimento úmido em blocos encostados na água.
- **Céu Rayleigh/Mie** com ciclo Dia/Noite, disco solar/lunar, nuvens procedurais, campo estrelado e modo **Chuva Forte** que acumula água real sobre o terreno.
- **Áudio 100% Procedural (WebAudio API)**: som espacial de correnteza, rugido vulcânico, chiado de vapor, passos/quebra por material e explosões.
- **Persistência local (`localStorage`)** com salvamento de deltas de terreno/fluidos, posição e configurações.

---

## 🎮 Controles

### 🖥️ Desktop
- **WASD / Setas**: Mover
- **Mouse**: Olhar (clique na tela para travar o ponteiro)
- **Clique Esquerdo**: Quebrar bloco / Drenar com esponja
- **Clique Direito**: Colocar bloco / Despejar Água ou Lava (segure para fluxo contínuo) / Detonar Dinamite
- **Espaço**: Pular / Nadar para cima / **Duplo Espaço ou `F`**: Alternar Voo
- **Shift**: Correr • **C / Ctrl**: Agachar (proteção contra queda em bordas)
- **1–9 ou Scroll**: Selecionar slot da hotbar
- **`E`**: Abrir paleta com todos os 22 blocos e ferramentas
- **`R`**: Alternar chuva • **`T`**: Avançar hora do dia • **`Esc`**: Menu / Configurações

### 📱 Mobile / Touch
- **Analógico esquerdo**: Mover (empurre ao máximo para correr)
- **Arrastar na tela**: Rotacionar câmera livremente (multi-touch simultâneo)
- **Botões laterais**: Quebrar, Usar/Despejar, Pular/Subir e Voar
- **Toque direto** na barra rápida, inventário de blocos, clima e configurações

---

## 🛠️ Rodar Localmente & Testes

```bash
npm install
npm run dev      # Servidor local (Vite)
npm test         # Suíte de testes automatizados (Vitest: conservação de massa, represa, viscosidade, obsidiana, raycast, mesher, save)
npm run build    # Typecheck TypeScript estrito + build de produção
```
