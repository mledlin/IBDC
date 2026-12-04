import TcpSocket from "react-native-tcp-socket";
import { Buffer } from "buffer";
import { TCP_CONFIG } from "@/utils/ServerConfig";
import {
    encodeServerRequest,
    decodeServerResponse,
    type ServerRequest,
    type ServerResponse,
} from "@/protobuf/ServerProtobufService";

/**
 * Tests the TCP connection to the server.
 */
export function testTcpConnection(): Promise<boolean> {
    return new Promise((resolve, reject) => {
        let finished = false;
        const socket = TcpSocket.createConnection(
            {
                host: TCP_CONFIG.host,
                port: TCP_CONFIG.port,
                timeout: TCP_CONFIG.timeoutMs,
            },
            () => {
                if (finished) return;
                finished = true;
                console.log("TCP connected successfully");
                socket.destroy();
                resolve(true);
            }
        );

        socket.on("error", (error) => {
            if (finished) return;
            finished = true;
            console.error("TCP connection failed:", error);
            socket.destroy();
            reject(error);
        });

        socket.on("timeout", () => {
            if (finished) return;
            finished = true;
            socket.destroy();
            reject(new Error("TCP connection timed out"));
        });

        socket.on("close", () => {
            if (finished) return;
            finished = true;
            reject(new Error("TCP connection closed before connecting"));
        });
    });
}

/**
 * Sends one length-delimited Protobuf request and reads one response.
 * encodeServerRequest already includes the varint length prefix.
 */
export function sendTcpRequest(request: ServerRequest): Promise<ServerResponse> {
    return new Promise((resolve, reject) => {
        const MAX_RESPONSE_SIZE = 16 * 1024 * 1024;
        let finished = false;
        let received = Buffer.alloc(0);
        let socket: ReturnType<typeof TcpSocket.createConnection> | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;

        let outgoing: Buffer;
        try {
            outgoing = Buffer.from(encodeServerRequest(request));
        } catch (error) {
            reject(error);
            return;
        }

        const finish = (error?: Error, response?: ServerResponse) => {
            if (finished) return;
            finished = true;
            if (timer !== undefined) clearTimeout(timer);
            socket?.destroy();

            if (error) reject(error);
            else if (response !== undefined) resolve(response);
            else reject(new Error("No server response received"));
        };

        timer = setTimeout(
            () => finish(new Error("TCP request timed out")),
            TCP_CONFIG.timeoutMs
        );

        try {
            socket = TcpSocket.createConnection(
                { host: TCP_CONFIG.host, port: TCP_CONFIG.port },
                () => {
                    if (finished) return;
                    console.log("TCP connected, sending Protobuf request");
                    socket?.write(outgoing);
                }
            );
        } catch (error) {
            finish(error instanceof Error ? error : new Error(String(error)));
            return;
        }

        socket.on("data", (data) => {
            if (finished) return;

            try {
                received = Buffer.concat([received, Buffer.from(data)]);

                // Read the unsigned varint length prefix (maximum 5 bytes).
                let messageLength = 0;
                let prefixLength = 0;
                let hasCompletePrefix = false;

                for (let i = 0; i < Math.min(received.length, 5); i++) {
                    const byte = received[i];
                    messageLength += (byte & 0x7f) * 2 ** (7 * i);
                    prefixLength++;
                    if ((byte & 0x80) === 0) {
                        hasCompletePrefix = true;
                        break;
                    }
                }

                if (!hasCompletePrefix) {
                    if (received.length >= 5) {
                        throw new Error("Invalid Protobuf response length prefix");
                    }
                    return;
                }

                if (messageLength <= 0 || messageLength > MAX_RESPONSE_SIZE) {
                    throw new Error("Invalid Protobuf response size");
                }

                // Bound memory use even if the peer never completes its response.
                if (received.length > MAX_RESPONSE_SIZE + 5) {
                    throw new Error("Protobuf response exceeded size limit");
                }

                if (received.length < prefixLength + messageLength) return;

                const payload = received.subarray(
                    prefixLength,
                    prefixLength + messageLength
                );
                const response = decodeServerResponse(payload);
                console.log("Protobuf response received:", response);

                if (response.errorResponse) {
                    finish(
                        new Error(
                            `Server error ${response.errorResponse.errorCode}: ` +
                            response.errorResponse.errorMessage
                        )
                    );
                    return;
                }

                finish(undefined, response);
            } catch (error) {
                finish(error instanceof Error ? error : new Error(String(error)));
            }
        });

        socket.on("error", (error) => {
            finish(error instanceof Error ? error : new Error(String(error)));
        });

        socket.on("timeout", () => finish(new Error("TCP socket timed out")));
        socket.on("close", () => {
            finish(new Error("TCP connection closed before receiving response"));
        });
    });
}
