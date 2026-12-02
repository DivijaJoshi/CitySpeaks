import { Server } from 'socket.io';

let io;

export const socketSetup = (server) => {
    io = new Server(server);
};

export const getIo = () => {
    if (!io) {
        throw new Error('Socket.io instance not initialized.');
    }
    return io;
};
