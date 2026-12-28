<!DOCTYPE html>
<html lang="pt-BR">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>{{ config('app.name', 'Sabiá') }}</title>
        <style>
            body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f8fafc; color: #0f172a; }
            main { max-width: 36rem; padding: 2rem; text-align: center; }
            h1 { font-size: 1.75rem; margin: 0 0 .75rem; }
            p { margin: 0 0 1rem; color: #475569; line-height: 1.6; }
            code { background: #e2e8f0; border-radius: .375rem; padding: .15rem .4rem; font-size: .9em; }
        </style>
    </head>
    <body>
        <main>
            <h1>{{ config('app.name', 'Sabiá') }}</h1>
            <p>API do Sabiá — chatbot de suporte com base de conhecimento e IA.</p>
            <p>A interface web é servida pelo frontend (<code>sabia-frontend</code>).<br>
            Os endpoints da API ficam sob <code>/api</code>.</p>
        </main>
    </body>
</html>
