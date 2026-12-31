# MINHA TV IPTV

Aplicação estática para organizar e reproduzir canais de TV ao vivo a partir de listas M3U/M3U8 e transmissões autorizadas. Feita com HTML, CSS e JavaScript, sem backend, conta ou serviço pago; funciona no GitHub Pages.

## Executar

Abra `index.html` em um navegador moderno ou inicie um servidor HTTP na pasta:

```sh
python3 -m http.server 8000
```

Acesse `http://localhost:8000`. A reprodução HLS usa o arquivo local `hls.min.js`, baseado no [hls.js](https://github.com/video-dev/hls.js/) (Apache-2.0); navegadores com HLS nativo usam o player integrado. Não é necessária uma CDN externa.

## Playlists e canais

- **Arquivo M3U/M3U8:** importe uma playlist do dispositivo. O parser lê `#EXTINF`, `tvg-name`, `tvg-id`, `tvg-logo`, `group-title` e `#EXTGRP`; canais são organizados pelo grupo.
- **URL:** informe uma URL HTTP(S) direta para a playlist. A importação depende de o servidor permitir CORS. Se CORS bloquear a leitura, baixe a playlist e importe o arquivo localmente. URLs HTTP também podem ser bloqueadas quando o app está aberto por HTTPS.
- **Canal manual:** adicione um nome, URL autorizada do stream, grupo e, opcionalmente, o logo.
- Busque por nome, ID, grupo e nome da lista; alterne listas, marque favoritos e retome canais recentes.

As playlists e preferências ficam no IndexedDB do navegador. Elas não sincronizam com outros dispositivos ou navegadores. Remover uma lista exclui apenas essa playlist e os favoritos/itens recentes associados.

## Player e EPG

O player reproduz HLS/M3U8 com hls.js ou com suporte HLS nativo do navegador. A reprodução ainda depende do stream estar disponível, ser compatível com CORS e não exigir credenciais/cabeçalhos que o navegador não possa fornecer.

Importe um arquivo XMLTV ou uma URL XMLTV para exibir o programa atual e o próximo. A programação é associada primeiro pelo `tvg-id` e, como alternativa, pelo nome do canal. A leitura por URL também depende de CORS. A programação importada e suas datas próximas ficam no IndexedDB local.

## Uso responsável e navegação

Use somente listas, logos e transmissões que você tem autorização para acessar. O app não inclui listas, canais, streams ou programação de demonstração. Os controles principais são botões navegáveis por teclado/controle: setas para cima/baixo percorrem canais, esquerda retorna à busca, direita move o foco ao player, Enter seleciona e Escape fecha menus.
