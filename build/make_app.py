"""Builds app/index.html (the online, sellable version) from the Claude artifact file.
Usage: python3 build/make_app.py /home/claude/libreta.html"""
import sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1]).read_text(encoding="utf8")
module = (root / "build" / "saas-module.js").read_text(encoding="utf8")

def swap(s, old, new):
    assert old in s, "missing: " + old[:80]
    return s.replace(old, new, 1)

s = src
s = swap(s, "Your money buddy. Answers use your Claude account.", "Your money buddy.")
s = swap(s, '`Your last change was not saved (${e?.code||"unknown error"}). Keep this page open and retry.`', "saveErrText(e)")
s = s.replace("<title>Notebook Money Tracker</title>", "<title>MIYA · Money In Your Account</title>")  # older sources
s = swap(s, "/* ---------- start ---------- */", module + "\n/* ---------- start ---------- */")

head = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; worker-src 'self' blob: https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' https://notebook-miya.netlify.app https://cdn.jsdelivr.net https://*.supabase.co wss://*.supabase.co https://api.open-meteo.com https://geocoding-api.open-meteo.com; img-src 'self' data: blob:; base-uri 'self'; form-action 'self'">
<meta name="theme-color" content="#F1A24B">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="MIYA">
<script>/* never run inside another site's frame (clickjacking) */if(top!==self){document.documentElement.style.display="none";try{top.location=location.href}catch(e){}}</script><script>/* one address for everyone: the GitHub copy sends people to the Netlify address when it is up (GitHub stays the backup) */(function(){var N="https://notebook-miya.netlify.app";if(location.hostname!=="aldrinapon.github.io"||/[?&]stay=1/.test(location.search))return;var go=function(){location.replace(N+location.pathname.replace(/^\\/miya-money-tracker/,"")+location.search+location.hash)};var t=setTimeout(function(){},0);try{fetch(N+"/manifest.webmanifest",{mode:"no-cors",cache:"no-store"}).then(go).catch(function(){})}catch(e){}})();</script>
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-192.png">
<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>
<script src="config.js"></script>
<script>if("serviceWorker"in navigator&&location.protocol==="https:")addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}))</script>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4"></script>
"""
# The artifact file starts with <title>, <meta>, <link> and <style>; keep them in <head>, the rest goes in <body>.
cut = s.index('<aside class="side"')
out = head + s[:cut] + "</head>\n<body>\n" + s[cut:] + "\n</body>\n</html>\n"
(root / "app" / "index.html").write_text(out, encoding="utf8")
print("wrote app/index.html", len(out), "bytes")
