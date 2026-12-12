# Throw to Zero

Web-based dartscorebord (PWA) voor **101**, **301**, **501** en **Cricket**, in Adiso-huisstijl (blauw `#1E5EFF`, licht/donker Material 3 Expressive, oranje `#FF6A1F` accenten).

## Starten (lokaal)

```powershell
npx --yes serve .
```

Of met Node:

```powershell
node -e "import('http').then(({createServer})=>import('fs').then(fs=>import('path').then(path=>{const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};createServer((q,r)=>{let p=path.join('.',q.url==='/'?'index.html':q.url.split('?')[0]);fs.readFile(p,(e,d)=>{r.writeHead(e?404:200,{'Content-Type':mime[path.extname(p)]||'application/octet-stream'});r.end(e?'Not found':d);});}).listen(8080,()=>console.log('http://localhost:8080'));})))"
```

## Publiceren op adiso.nl

De app draait op https://adiso.nl/throwtozero/app/ (productpagina: https://adiso.nl/throwtozero/). Kopieer een nieuwe versie naar de website en push die repo:

```powershell
node publish.mjs ../adiso-site
```

## Tests draaien

```powershell
node --test tests/engine.test.mjs
```
