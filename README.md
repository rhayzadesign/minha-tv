# MINHA TV

Central pessoal de entretenimento, feita com HTML, CSS e JavaScript sem servidor ou dependências de build. A interface permite organizar links autorizados por categoria e abrir transmissões compatíveis em um player integrado.

## Usar

Abra `index.html` em um navegador moderno ou publique os arquivos `index.html`, `styles.css` e `app.js` no GitHub Pages. Para testar localmente, inicie um servidor estático na pasta do projeto, por exemplo:

```sh
python3 -m http.server 8000
```

Depois acesse `http://localhost:8000`.

Use **Adicionar conteúdo** para cadastrar um nome, link, categoria e tipo. Itens podem ser filtrados, pesquisados, organizados por nome ou data, editados e removidos. A biblioteca é armazenada no `localStorage` deste navegador e dispositivo; ela não sincroniza entre navegadores e pode ser apagada ao limpar os dados do site.

## Reprodução e fontes

- Cadastre somente conteúdo e links que você tem autorização para acessar.
- A opção **Vídeo / transmissão** envia a URL ao elemento de vídeo nativo do navegador. A reprodução depende do formato, CORS, disponibilidade e suporte do navegador; links M3U8 só funcionam quando há suporte HLS nativo.
- A opção **Página / link externo** abre o endereço em uma nova aba.
- O projeto não inclui canais, listas ou transmissões de exemplo, e não oferece fontes de conteúdo.

## Limites atuais e evolução

O aplicativo é estático e não usa serviço pago, backend, conta ou servidor. Listas M3U/M3U8 e dados EPG não são importados nesta versão. A estrutura separa os dados pessoais por categoria e deixa espaço para uma futura integração de importação de listas e programação, sem incorporar fontes não autorizadas.

## Publicação

O site público fica em [rhayzadesign.github.io/minha-tv](https://rhayzadesign.github.io/minha-tv/). A publicação do GitHub Pages usa a raiz (`/`) da branch configurada no repositório.
