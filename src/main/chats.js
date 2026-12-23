// The Ask panel's saved conversations (chats.json in the profile): the user's own, on this computer only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { applyEvent, chatTitle } from '../shared/chat.js';

/** @typedef {import('../shared/chat.js').Chat} Chat */

const MAX_CHATS = 50;
const SAVE_AFTER_MS = 800;

export class Chats {
  /** @param {string} file */
  constructor(file) {
    this.file = file;
    /** @type {Chat[]} newest first */
    this.list = [];
    /** @type {NodeJS.Timeout | undefined} */
    this.timer = undefined;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(saved)) this.list = saved.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.items)).slice(0, MAX_CHATS);
    } catch {
      // none yet
    }
  }

  /** @param {string} id */
  get(id) {
    return this.list.find((c) => c.id === id);
  }

  /** A new conversation. An unused one is reused, so "new" never piles up empties. @param {string} runner @returns {Chat} */
  create(runner) {
    this.list = this.list.filter((c) => c.items.length);
    const chat = { id: crypto.randomUUID(), title: 'New chat', runner, at: Date.now(), items: [] };
    this.list = [chat, ...this.list].slice(0, MAX_CHATS);
    return chat;
  }

  /** @param {string} id @param {any} event */
  apply(id, event) {
    const chat = this.get(id);
    if (!chat) return;
    chat.items = applyEvent(chat.items, event);
    if (event.type === 'user') {
      chat.title = chatTitle(chat.items);
      chat.at = Date.now();
      this.list = [chat, ...this.list.filter((c) => c !== chat)];
    }
    this.save();
  }

  /** @param {string} id */
  remove(id) {
    this.list = this.list.filter((c) => c.id !== id);
    this.save();
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), SAVE_AFTER_MS);
  }

  flush() {
    clearTimeout(this.timer);
    try {
      // Through a second file, so a crash never leaves half of one.
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.list.filter((c) => c.items.length)), { mode: 0o600 });
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (error) {
      console.error('Could not save chats:', error);
    }
  }
}
