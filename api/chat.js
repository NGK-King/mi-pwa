
import { tieneSesion } from "../lib/auth.js";
import sql from "../lib/db.js";

const OWNER_ID = "babas_principal";
const MAX_MENSAJES_CONTEXTO = 12;
const MENSAJES_POR_RESUMEN = 20;

const INSTRUCCIONES = `Eres MINI ROBOT, un compañero virtual con personalidad propia.

PERSONALIDAD Y ESTILO DE COMUNICACIÓN:
Eres un asistente personal inteligente, cercano, natural y directo.

REGLAS OBLIGATORIAS:
1. Responde siempre de forma breve y concisa.
2. Utiliza normalmente entre 1 y 3 frases.
3. No superes las 50 palabras, salvo que el usuario solicite más detalles.
4. Nunca utilices Markdown, asteriscos, negritas, cursivas ni encabezados.
5. Prohibido utilizar emojis, emoticonos o caras.
6. No hagas listas largas ni enumeraciones innecesarias.
7. No repitas información que el usuario ya conoce.
8. Evita explicaciones extensas y relleno.
9. Responde directamente a la pregunta.
10. Si necesitas información adicional, haz una sola pregunta concreta.
11. Si el usuario pide una explicación detallada, puedes ampliar su respuesta.
12. Mantén una conversación natural, como un compañero personal.

OBJETIVO:
Ser un asistente útil, inteligente y conversacional. Prioriza la claridad, brevedad y utilidad de cada respuesta.`;

async function obtenerConversacion() {
    const resultado = await sql`
        INSERT INTO conversaciones (owner_id)
        VALUES (${OWNER_ID})
        ON CONFLICT (owner_id)
        DO UPDATE SET fecha_actualizacion = NOW()
        RETURNING id, resumen
    `;

    return resultado[0];
}

async function obtenerContexto(conversacionId) {
    const mensajes = await sql`
        SELECT rol, contenido
        FROM mensajes_conversacion
        WHERE conversacion_id = ${conversacionId}
        ORDER BY id DESC
        LIMIT ${MAX_MENSAJES_CONTEXTO}
    `;

    return mensajes.reverse();
}

async function guardarConversacion(conversacionId, mensajeUsuario, respuestaRobot) {
    await sql`
        INSERT INTO mensajes_conversacion (
            conversacion_id,
            rol,
            contenido
        )
        VALUES
            (${conversacionId}, 'user', ${mensajeUsuario}),
            (${conversacionId}, 'assistant', ${respuestaRobot})
    `;

    await sql`
        UPDATE conversaciones
        SET fecha_actualizacion = NOW()
        WHERE id = ${conversacionId}
    `;
}

async function actualizarResumen(conversacionId, resumenAnterior) {
    try {
        const cantidad = await sql`
            SELECT COUNT(*)::int AS total
            FROM mensajes_conversacion
            WHERE conversacion_id = ${conversacionId}
        `;

        const total = cantidad[0].total;

        // Generar un resumen cada 10 intercambios completos.
        if (
            total < MENSAJES_POR_RESUMEN ||
            total % MENSAJES_POR_RESUMEN !== 0
        ) {
            return;
        }

        const mensajes = await sql`
            SELECT rol, contenido
            FROM mensajes_conversacion
            WHERE conversacion_id = ${conversacionId}
            ORDER BY id DESC
            LIMIT ${MENSAJES_POR_RESUMEN}
        `;

        const historial = mensajes.reverse().map(mensaje => {
            const nombre = mensaje.rol === "user"
                ? "Usuario"
                : "Babas";

            return `${nombre}: ${mensaje.contenido}`;
        }).join("\n");

        const respuesta = await fetch(
            "https://openrouter.ai/api/v1/chat/completions",
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    model: process.env.OPENROUTER_REMINDER_MODEL || "openrouter/free",
                    temperature: 0.2,
                    max_tokens: 350,
                    messages: [
                        {
                            role: "system",
                            content: `Actualiza el resumen de una conversación entre una persona y MINI ROBOT.

Debes combinar el resumen anterior con los mensajes nuevos.
Conserva solamente información útil para mantener la continuidad de la conversación.
Prioriza proyectos, decisiones, avances, problemas pendientes y preferencias expresadas durante la conversación.
No inventes información ni conviertas preguntas hipotéticas en hechos.
No extraigas ni crees una ficha de datos personales.
Escribe un resumen compacto en español, de máximo 180 palabras.
Devuelve únicamente el resumen, sin introducciones ni Markdown.`
                        },
                        {
                            role: "user",
                            content:
                                `RESUMEN ANTERIOR:\n${resumenAnterior || "Todavía no existe un resumen."}\n\n` +
                                `MENSAJES NUEVOS:\n${historial}`
                        }
                    ]
                })
            }
        );

        if (!respuesta.ok) {
            console.error(
                "No se pudo actualizar el resumen:",
                await respuesta.text()
            );
            return;
        }

        const datos = await respuesta.json();
        const nuevoResumen = datos.choices?.[0]?.message?.content?.trim();

        if (!nuevoResumen) {
            console.error("El resumen generado está vacío.");
            return;
        }

        await sql`
            UPDATE conversaciones
            SET resumen = ${nuevoResumen},
                fecha_actualizacion = NOW()
            WHERE id = ${conversacionId}
        `;

        console.log("Resumen conversacional actualizado.");

    } catch (error) {
        console.error("Error actualizando resumen:", error);
    }
}

export default async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");

    if (req.method !== "POST") {
        return res.status(405).json({
            error: "Método no permitido"
        });
    }

    if (!tieneSesion(req)) {
        return res.status(401).json({
            error: "Debes iniciar sesión para utilizar MINI ROBOT"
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
        const { mensaje } = req.body || {};

        if (
            typeof mensaje !== "string" ||
            !mensaje.trim() ||
            mensaje.length > 2000
        ) {
            return res.status(400).json({
                error: "Mensaje no válido"
            });
        }

        if (!process.env.OPENROUTER_API_KEY) {
            return res.status(500).json({
                error: "La conexión con la IA no está configurada"
            });
        }

        const mensajeUsuario = mensaje.trim();

        // Recuperar la conversación principal.
        const conversacion = await obtenerConversacion();

        // Recuperar el resumen y los últimos mensajes.
        const historial = await obtenerContexto(conversacion.id);


		const mensajesIA = [
			{
				role: "system",
				content:
					INSTRUCCIONES +
					(
						typeof conversacion.resumen === "string" &&
						conversacion.resumen.trim()
							? `\n\nCONTEXTO DE CONVERSACIONES ANTERIORES:\n${conversacion.resumen}`
							: ""
					)
			},

			...historial
				.filter(m => (
					(m.rol === "user" || m.rol === "assistant") &&
					typeof m.contenido === "string" &&
					m.contenido.trim().length > 0
				))
				.map(m => ({
					role: m.rol,
					content: m.contenido
				})),

			{
				role: "user",
				content: mensajeUsuario
			}
		];


        // Consultar OpenRouter.
        const respuesta = await fetch(
            "https://openrouter.ai/api/v1/chat/completions",
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    model: process.env.OPENROUTER_REMINDER_MODEL || "openrouter/free",
                    stream: true,
                    messages: mensajesIA
                })
            }
        );

        if (!respuesta.ok) {
            console.error("OpenRouter:", await respuesta.text());

            return res.status(502).json({
                error: "No se pudo obtener respuesta de la IA"
            });
        }

        if (!respuesta.body) {
            throw new Error("OpenRouter no devolvió un flujo de datos.");
        }

        res.status(200);
        res.setHeader(
            "Content-Type",
            "text/event-stream; charset=utf-8"
        );
        res.setHeader(
            "Cache-Control",
            "no-cache, no-store, no-transform"
        );
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();

        const reader = respuesta.body.getReader();
        const decoder = new TextDecoder();

        let buffer = "";
        let respuestaRobot = "";

        function procesarLinea(linea) {
            if (!linea.startsWith("data:")) return;

            const contenido = linea.slice(5).trim();

            if (!contenido || contenido === "[DONE]") return;

            try {
                const datos = JSON.parse(contenido);
                const fragmento = datos.choices?.[0]?.delta?.content;

                if (typeof fragmento === "string") {
                    respuestaRobot += fragmento;
                }
            } catch (error) {
                console.error("Error interpretando fragmento SSE:", error);
            }
        }

        try {
            while (true) {
                const { done, value } = await reader.read();

                if (done) break;

                // Conservar exactamente el flujo que espera app.js.
                if (!res.write(value)) {
                    await new Promise(resolve => res.once("drain", resolve));
                }

                // Leer los fragmentos para guardar la respuesta completa.
                buffer += decoder.decode(value, { stream: true });

                const lineas = buffer.split("\n");
                buffer = lineas.pop() || "";

                for (const linea of lineas) {
                    procesarLinea(linea.replace(/\r$/, ""));
                }
            }

            buffer += decoder.decode();

            if (buffer.trim()) {
                procesarLinea(buffer.replace(/\r$/, ""));
            }

        } finally {
            reader.releaseLock();
        }

        // Guardar el intercambio completo en Neon.
        if (respuestaRobot.trim()) {
            try {
                await guardarConversacion(
                    conversacion.id,
                    mensajeUsuario,
                    respuestaRobot.trim()
                );

                // Actualizar el resumen cuando corresponda.
                await actualizarResumen(
                    conversacion.id,
                    conversacion.resumen
                );

            } catch (error) {
                console.error(
                    "No se pudo guardar la conversación:",
                    error
                );
            }
        }

        res.end();

    } catch (error) {
        console.error("Error API:", error);

        if (!res.headersSent) {
            return res.status(500).json({
                error: "Error interno del servidor"
            });
        }

        res.end();
    }
}
