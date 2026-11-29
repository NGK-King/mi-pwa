
import { tieneSesion } from "../lib/auth.js";

export default async function handler(req, res) {

    res.setHeader("Cache-Control", "no-store");

    if (req.method !== "GET") {
        return res.status(405).json({
            error: "Método no permitido"
        });
    }

    const cookieRecibida = req.headers.cookie || "";

    const cookieEncontrada = cookieRecibida
        .split(";")
        .some(parte =>
            parte.trim().startsWith("mini_robot_session=")
        );

    const autenticada = tieneSesion(req);

    return res.status(200).json({
        authenticated: autenticada,
        diagnostico: {
            cookieRecibida: cookieEncontrada,
            sesionValida: autenticada
        }
    });
}
