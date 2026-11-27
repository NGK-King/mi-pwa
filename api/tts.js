
import { tieneSesion } from "../lib/auth.js";
import { EdgeTTS } from "node-edge-tts";

export default async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");

    if (req.method !== "POST") {
        return res.status(405).json({
            error: "Método no permitido"
        });
    }

    if (!tieneSesion(req)) {
        return res.status(401).json({
            error: "Debes iniciar sesión"
        });
    }

    const origen = req.headers.origin;
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const protocolo = req.headers["x-forwarded-proto"] || "https";

    if (origen && origen !== `${protocolo}://${host}`) {
        return res.status(403).json({
            error: "Origen no autorizado"
        });
    }

    try {
        const { texto } = req.body || {};

        if (
            typeof texto !== "string" ||
            !texto.trim() ||
            texto.length > 500
        ) {
            return res.status(400).json({
                error: "Texto vacío o demasiado largo"
            });
        }

        const tts = new EdgeTTS({
            voice: "es-PE-AlexNeural",
            lang: "es-PE",
            outputFormat: "audio-24khz-48kbitrate-mono-mp3",
            timeout: 20000
        });

        const partes = [];

        for await (const parte of tts.streamAudio(texto.trim())) {
            if (Buffer.isBuffer(parte)) {
                partes.push(parte);
            }
        }

        const audio = Buffer.concat(partes);

        if (!audio.length) {
            throw new Error("No se recibió audio");
        }

        res.setHeader("Content-Type", "audio/mpeg");
        res.setHeader("Content-Length", audio.length);

        return res.status(200).send(audio);

    } catch (error) {
        console.error("Error TTS:", error);

        return res.status(502).json({
            error: "No se pudo generar la voz de Babas"
        });
    }
}
