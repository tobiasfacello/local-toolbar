# @local-toolbar/bridge

Lleva los comentarios que dejás en el navegador hasta un agente que corre en la
misma máquina. Un proceso, dos transportes:

- **HTTP** en `127.0.0.1:7331` — lo consume la extensión y el camino npm.
- **MCP sobre stdio** — lo consume Claude Code.

```bash
node bin/cli.js        # sólo HTTP
node bin/cli.js mcp    # HTTP + MCP
```

## Con Claude Code

```json
{
  "mcpServers": {
    "local-toolbar": {
      "command": "node",
      "args": ["/ruta/a/local-toolbar/apps/bridge/bin/cli.js", "mcp"]
    }
  }
}
```

| Herramienta | Para qué |
|---|---|
| `list_comments` | los abiertos, filtrables por origen y URL |
| `get_comment` | uno solo, con su screenshot si hay |
| `resolve_comment` | marcarlo hecho después de aplicar el cambio |

## Quién es dueño de qué

El navegador es la fuente de verdad. Los pins tienen que volver después de un
reload aunque no haya ningún agente corriendo, así que viven en el storage de la
extensión y este proceso es un espejo: cada sync reemplaza el set de un origen
entero en vez de mergear, porque un merge resucitaría comentarios que el usuario
borró mientras nadie escuchaba.

La única excepción viaja al revés. Cuando el agente resuelve un comentario, ese
id queda en un set aparte que el sync **no** borra, y vuelve en la respuesta del
`PUT` para que el navegador lo aplique. Sin eso, el siguiente push lo levantaría
de nuevo como abierto y el agente repetiría el trabajo.

## Dos instancias

Dos sesiones de Claude Code pueden arrancar el puente; sólo una puede escuchar
en el puerto. La segunda no falla: sigue hablando MCP, **como cliente HTTP de la
primera**. No lee ni escribe el archivo por su cuenta — el proceso dueño mantiene
su estado en memoria, así que una resolución escrita al disco nunca le llegaría,
y el navegador sólo habla con el dueño.

Si el puerto lo tiene algo que no es el puente, el proceso se niega a arrancar en
vez de mandar el contenido de tus páginas a un servidor desconocido. Lo distingue
por la firma de `GET /health`.

## Dónde guarda

`~/.local-toolbar/comments.json`, o `$LOCAL_TOOLBAR_HOME/comments.json`. Se
escribe a un temporal y se renombra, así que un corte a la mitad deja el archivo
viejo o el nuevo, nunca uno truncado.

## HTTP

| Ruta | Método | |
|---|---|---|
| `/health` | GET | firma, para que otra instancia sepa que somos nosotros |
| `/comments` | PUT | sync desde el navegador; devuelve `resolvedByAgent` |
| `/comments` | GET | listar (`?origin=`, `?url=`, `?status=open\|resolved\|any`) |
| `/comments/:id/resolve` | POST | resolver |
