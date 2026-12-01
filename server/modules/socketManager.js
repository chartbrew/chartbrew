const { Server } = require("socket.io");
const { createAdapter } = require("@socket.io/redis-adapter");
const Redis = require("ioredis");
const { getRedisOptions } = require("../redisConnection");
const db = require("../models/models");
const sso = require("./teamSso/access");
const verifySessionToken = require("./verifySessionToken");

/**
 * Socket.IO Manager for Chartbrew
 *
 * Handles real-time communication for AI orchestrations and other features.
 * Provides room-based isolation for teams/users and progress tracking.
 *
 * Uses Redis adapter for cross-process communication when Redis is available,
 * enabling proper scaling across multiple workers or nodes.
 */

const AI_SESSION_ROOM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isAiSessionRoomId(conversationId) {
  return typeof conversationId === "string" && AI_SESSION_ROOM_ID.test(conversationId);
}

class SocketManager {
  constructor() {
    this.io = null;
    this.activeConnections = new Map(); // userId -> socket
    this.roomConnections = new Map(); // room -> Set of socket IDs
    this.pubClient = null;
    this.subClient = null;
  }

  async authenticateToken(token) {
    if (!token) {
      throw new Error("Token is required");
    }

    const blacklisted = await db.TokenBlacklist.findOne({ where: { token } });
    if (blacklisted) {
      throw new Error("Unauthorized access");
    }

    let decoded;
    try {
      decoded = verifySessionToken(token);
    } catch {
      decoded = sso.verifyScoped(token);
    }

    if (!decoded?.id) {
      throw new Error("Unauthorized access");
    }

    const user = await db.User.findByPk(decoded.id);
    if (!user || !verifySessionToken.isCurrentSession(decoded, user)) {
      throw new Error("Unauthorized access");
    }

    user.socketClaims = decoded;
    return user;
  }

  async canJoinConversation(userId, conversationId, teamId = null) {
    if (!userId || !conversationId) {
      return false;
    }

    const conversation = await db.AiConversation.findOne({
      where: { id: conversationId },
    });
    if (conversation) {
      if (`${conversation.user_id}` !== `${userId}`) return false;
      if (teamId && `${conversation.team_id}` !== `${teamId}`) return false;
      return true;
    }

    // Ephemeral Ask sessions emit progress to conversation:{sessionId} before a
    // saved conversation exists. Allow the authenticated team member to join.
    return isAiSessionRoomId(conversationId) && Boolean(teamId);
  }

  async initialize(server) {
    this.io = new Server(server, {
      cors: {
        origin: process.env.VITE_APP_CLIENT_HOST || false,
        methods: ["GET", "POST"],
        credentials: true
      },
      transports: ["websocket", "polling"],
      pingTimeout: 60000,
      pingInterval: 25000,
      path: "/socket.io"
    });

    // Try to set up Redis adapter for cross-process communication
    await this.setupRedisAdapter();

    this.setupConnectionHandling();
  }

  async setupRedisAdapter() {
    try {
      const redisConfig = getRedisOptions();

      // Check if Redis is configured (host is set)
      if (!redisConfig.host) {
        console.log("Redis not configured, using in-memory adapter"); // eslint-disable-line
        return;
      }

      // Create Redis clients for pub/sub with proper error handling
      this.pubClient = new Redis({
        ...redisConfig,
        lazyConnect: true, // Don't connect immediately, we'll connect explicitly
        maxRetriesPerRequest: null, // Required for adapter
        enableReadyCheck: true,
        retryStrategy(times) {
          const delay = Math.min(times * 50, 2000);
          return delay;
        },
      });

      this.subClient = this.pubClient.duplicate();

      // Set up error handlers before connecting
      this.pubClient.on("error", (err) => {
        console.error("Socket.IO Redis Pub Client Error:", err.message); // eslint-disable-line
      });

      this.subClient.on("error", (err) => {
        console.error("Socket.IO Redis Sub Client Error:", err.message); // eslint-disable-line
      });

      // Set up reconnection handlers
      this.pubClient.on("reconnecting", () => {
        console.log("Socket.IO Redis Pub Client reconnecting..."); // eslint-disable-line
      });

      this.subClient.on("reconnecting", () => {
        console.log("Socket.IO Redis Sub Client reconnecting..."); // eslint-disable-line
      });

      // Set up ready handlers
      this.pubClient.on("ready", () => {
        console.log("Socket.IO Redis Pub Client ready"); // eslint-disable-line
      });

      this.subClient.on("ready", () => {
        console.log("Socket.IO Redis Sub Client ready"); // eslint-disable-line
      });

      // Connect both clients and wait for them to be ready
      await Promise.all([
        this.pubClient.connect(),
        this.subClient.connect()
      ]);

      // Use Redis adapter for cross-process communication with recommended options
      this.io.adapter(createAdapter(this.pubClient, this.subClient, {
        key: "socket.io",
        publishOnSpecificResponseChannel: true, // More efficient for multi-server setups
      }));

      console.log("✓ Socket.IO Redis adapter enabled for cross-process communication"); // eslint-disable-line
    } catch (error) {
      console.warn("Failed to set up Redis adapter, using in-memory adapter:", error.message); // eslint-disable-line

      // Clean up clients if setup failed
      if (this.pubClient) {
        this.pubClient.disconnect();
        this.pubClient = null;
      }
      if (this.subClient) {
        this.subClient.disconnect();
        this.subClient = null;
      }
    }
  }

  setupConnectionHandling() {
    this.io.on("deliver-authorized", (...args) => this.emitLocalAuthorized(...args));
    this.io.on("connection", (socket) => {
      // Authentication middleware
      socket.on("authenticate", async (data) => {
        const { token, teamId } = data;
        let user;

        try {
          user = await this.authenticateToken(token);
          if (teamId && !await this.canReceive(user.socketClaims, teamId)) throw new Error("Team access denied");
          if (user.socketClaims.ssoTeam && !teamId) throw new Error("Select your team");
          if (socket.userId) {
            for (const room of socket.rooms) {
              if (room !== socket.id) socket.leave(room);
            }
          }
          // Keep the credential local to the connection that received it.
          socket.sessionToken = token;
          socket.data.teamId = teamId;
        } catch (error) {
          socket.emit("authenticated", { success: false, error: error.message || "Unauthorized access" });
          return;
        }

        // Remove old connection for this user if exists
        const existingSocket = this.activeConnections.get(user.id);
        if (existingSocket && existingSocket.id !== socket.id) {
          existingSocket.disconnect(true);
        }

        this.activeConnections.set(user.id, socket);
        // oxlint-disable-next-line no-param-reassign
        socket.userId = user.id;
        // oxlint-disable-next-line no-param-reassign
        socket.teamId = teamId;

        // Join team room for team-wide broadcasts
        if (teamId) {
          socket.join(`team:${teamId}`);
          this.addToRoom(`team:${teamId}`, socket.id);
        }

        // Join user room for private messages
        socket.join(`user:${user.id}`);
        this.addToRoom(`user:${user.id}`, socket.id);

        socket.emit("authenticated", { success: true });
      });

      // Handle conversation room joining
      socket.on("join-conversation", async (data) => {
        const { conversationId } = data;
        if (!conversationId) {
          return;
        }

        if (!socket.userId) {
          // Not authenticated yet, queue this for after authentication
          return;
        }

        const canJoin = await this.canJoinConversation(socket.userId, conversationId, socket.teamId);
        if (!canJoin) {
          socket.emit("conversation-join-denied", { conversationId });
          return;
        }

        socket.join(`conversation:${conversationId}`);
        this.addToRoom(`conversation:${conversationId}`, socket.id);
      });

      // Handle conversation room leaving
      socket.on("leave-conversation", (data) => {
        const { conversationId } = data;
        if (conversationId) {
          socket.leave(`conversation:${conversationId}`);
          this.removeFromRoom(`conversation:${conversationId}`, socket.id);
        }
      });

      // Handle disconnection
      socket.on("disconnect", () => {
        // Clean up from rooms
        this.roomConnections.forEach((sockets) => {
          if (sockets.has(socket.id)) {
            sockets.delete(socket.id);
          }
        });

        // Clean up active connections
        if (socket.userId) {
          this.activeConnections.delete(socket.userId);
        }
      });
    });
  }

  addToRoom(room, socketId) {
    if (!this.roomConnections.has(room)) {
      this.roomConnections.set(room, new Set());
    }
    this.roomConnections.get(room).add(socketId);
  }

  removeFromRoom(room, socketId) {
    const roomSockets = this.roomConnections.get(room);
    if (roomSockets) {
      roomSockets.delete(socketId);
      if (roomSockets.size === 0) {
        this.roomConnections.delete(room);
      }
    }
  }

  async canReceive(claims, teamId) {
    if (!claims || !teamId || (claims.exp && claims.exp * 1000 <= Date.now())) return false;
    const member = await db.TeamRole.findOne({ where: { user_id: claims.id, team_id: teamId } });
    if (!member) return false;
    return sso.authorize({ route: { path: "/team/:id" }, params: { id: teamId } }, claims);
  }

  emitAuthorized(room, event, data, teamId) {
    if (!this.io) return;
    if (this.pubClient) this.io.serverSideEmit("deliver-authorized", room, event, data, teamId);
    return this.emitLocalAuthorized(room, event, data, teamId);
  }

  async emitLocalAuthorized(room, event, data, teamId) {
    if (!this.io) return;
    try {
      const sockets = await this.io.local.in(room).fetchSockets();
      await Promise.all(sockets.map(async (socket) => {
        const token = socket.sessionToken;
        let user;
        try {
          user = await this.authenticateToken(token);
        } catch {
          return;
        }
        const allowed = await this.canReceive(user.socketClaims, teamId || socket.data.teamId);
        if (allowed && socket.sessionToken === token && socket.rooms.has(room)) socket.emit(event, data);
      }));
    } catch (error) {
      console.warn("Could not verify access for a live update."); // eslint-disable-line
    }
  }

  // Emit progress events for AI orchestration
  emitProgress(conversationId, event, data = {}) {
    if (!this.io) return; // Skip if not initialized
    const room = `conversation:${conversationId}`;
    this.emitAuthorized(room, "ai-progress", {
      conversationId,
      event,
      data,
      timestamp: new Date().toISOString()
    });
  }

  // Emit to specific user
  emitToUser(userId, event, data = {}) {
    if (!this.io) return; // Skip if not initialized
    const room = `user:${userId}`;
    this.emitAuthorized(room, event, data, data.teamId);
  }

  // Emit to team
  emitToTeam(teamId, event, data = {}) {
    if (!this.io) return; // Skip if not initialized
    const room = `team:${teamId}`;
    this.emitAuthorized(room, event, data, teamId);
  }

  // Get active connections count
  getActiveConnections() {
    return this.activeConnections.size;
  }

  // Get room connections count
  getRoomConnections(room) {
    const roomSockets = this.roomConnections.get(room);
    return roomSockets ? roomSockets.size : 0;
  }
}

// Export singleton instance
const socketManager = new SocketManager();
module.exports = socketManager;
