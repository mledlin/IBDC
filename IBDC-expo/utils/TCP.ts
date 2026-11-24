import TcpSocket from "react-native-tcp-socket";
import { TCP_CONFIG } from "@/utils/ServerConfig";

export function testTcpConnection(): Promise<boolean> {
    return new Promise((resolve, reject) => {
        const socket = TcpSocket.createConnection(
            {
                host: TCP_CONFIG.host,
                port: TCP_CONFIG.port,
                timeout: TCP_CONFIG.timeoutMs,
            },
            () => {
                console.log("TCP connected successfully");

                socket.destroy();
                resolve(true);
            }
        );

        socket.on("error", (error) => {
            console.error("TCP connection failed:", error);
            socket.destroy();
            reject(error);
        });

        socket.on("timeout", () => {
            socket.destroy();
            reject(new Error("TCP connection timed out"));
        });
    });
}