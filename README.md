# Ateliê CK

Hub pessoal de projetos para Windows. Reúne pastas, repositórios, notas, decisões, tarefas, mapa e navegador em um só lugar, com os dados guardados no computador e sem serviços pagos. O cenário é o Astrolábio de WarloCK's, em 3D, e cada parte da tela leva a uma função do hub.

## Instalar

O instalador é gerado em `instalador/AtelieCK-Instalador-1.0.0.exe`. Ele instala para o usuário atual, sem pedir administrador, e cria atalhos na área de trabalho e no menu Iniciar.

O arquivo não tem assinatura digital, então o Windows pode mostrar o aviso do SmartScreen. Nesse caso, use "Mais informações" e "Executar assim mesmo".

O instalador passa do limite de 100 MB por arquivo do GitHub e por isso fica fora do repositório.

## Executar e compilar

Requer Node.js 22 ou mais novo.

| Comando | Resultado |
|---|---|
| `npm install` | Instala as dependências |
| `npm run iniciar` | Compila e abre o aplicativo |
| `npm run verificar` | Confere os tipos |
| `npm run testar` | Executa todos os testes no aplicativo real |
| `npm run medir` | Mede abertura, busca, fluidez e memória nesta máquina |
| `npm run instalador` | Gera `instalador/AtelieCK-Instalador-1.0.0.exe` |
| `npm run ativos` | Refaz o personagem a partir dos fontes |
| `npm run marca` | Refaz ícones e emblema a partir das referências |

Para medir o aplicativo instalado, no Prompt de Comando:

```bat
npm run medir -- "%LOCALAPPDATA%\Programs\AtelieCK\AtelieCK.exe"
```

## Dados

Banco, anexos e capturas ficam em `%APPDATA%\AtelieCK`. Desinstalar não apaga essa pasta. O backup em Ajustes gera um arquivo único, que pode ser restaurado em outra instalação.

Arquivos de credenciais, como `.env`, chaves e listas de senhas, nunca são lidos nem entram na busca. A integração com o GitHub só lê.

## Escolhas técnicas

Electron oferece navegador incorporado, bandeja e instalador no mesmo pacote. SQLite com busca de texto (FTS5) já vem no Node do Electron, sem módulos nativos para compilar. Three.js desenha a cena, separada da interface. As páginas visitadas rodam em uma sessão isolada, sem acesso às funções do hub.

| Pasta | Conteúdo |
|---|---|
| `src/main` | Banco, indexação, GitHub, calendário, backup, navegador e janelas |
| `src/renderer` | Telas e editor |
| `src/renderer/cena` | Astrolábio, mapa, câmera e personagem |
| `tools/personagem` | Fontes da malha, texturas, esqueleto e animações de WarloCK's |
| `assets/personagem` | Modelo `warlocks.glb` e vistas para comparação |
| `assets/referencias` | Imagens de referência |
| `tests` | Testes e medição |

## O que foi testado

Os testes abrem o aplicativo real e usam a interface. Rodaram em Linux e passaram.

| Fluxo | Teste |
|---|---|
| Capturar ideia, atribuir a projeto, decisão ligada a arquivo, reiniciar, buscar, mapa, abrir original, navegador, tarefa com URL e captura, concluir, registrar o dia | `fluxo-completo` |
| A mesma sequência com movimento reduzido | `fluxo-reduzido` |
| Três destinos em sequência rápida, Voltar durante a transição, teclado, redimensionamento, bandeja | `navegacao` |
| Salvar durante a animação, falha de gravação com nova tentativa, celebração só após gravar | `gravacao` |
| Importação em lote, privacidade, reconexão de pasta, PDF, calendário, exemplos removíveis, backup | `dados` |
| Servidor local, HTML da pasta, isolamento das páginas, captura | `navegador` |

O instalador do Windows foi verificado com Wine 9: instala, cria os atalhos, o executável inicia e cria o banco, e a desinstalação remove o programa e mantém os dados. Importação, busca, exclusões, reconexão e backup também rodaram com o executável do Windows. A janela não pôde ser vista ali, porque esse Wine não sustenta janelas do Electron.

## Medição

Máquina: contêiner Linux, Intel Xeon 2,10 GHz, 4 núcleos, 16 GB, sem placa de vídeo (cena desenhada pelo processador). Acervo: 40 projetos e 2.000 arquivos de texto.

| Medida | Valor |
|---|---|
| Abertura até a interface responder | 4,6 s |
| Indexação do acervo | 7 s, com navegação livre durante o processo |
| Busca por palavra rara | 1 ms |
| Busca por palavra presente em todos os textos | 9 ms |
| Memória com a cena ativa | 1.038 MB |
| Memória na bandeja | 992 MB |
| Processador com a cena ativa | 12% |
| Processador na bandeja | 1,8% |
| Fluidez nas transições | 2 quadros por segundo |

Fluidez e memória refletem a falta de placa de vídeo e não servem de previsão para um computador com Iris Xe.

## Pendências

Dependem do computador de uso (i5-1235U, 16 GB, Iris Xe):

- [ ] Instalar e abrir a janela no Windows
- [ ] Rodar `npm run medir` e conferir fluidez e memória, ajustando a qualidade em Ajustes se necessário
- [ ] Conferir atalho global, notificações, bandeja e início com o Windows
- [ ] Conferir a abertura do projeto na IDE instalada
- [ ] Conectar o GitHub com uma conta real

Ainda sem definição:

- [ ] Assinatura digital do instalador
- [ ] Atualização automática; por enquanto, instalar uma versão nova por cima preserva os dados
- [ ] Importação de eventos de calendário; hoje existe a exportação `.ics`
