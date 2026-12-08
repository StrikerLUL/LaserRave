// Undo / redo for the editors (stage builder, pattern editor).
// Keeps whole snapshots (the edited data is small): commit() after every
// change, undo()/redo() return the snapshot to restore. A commit equal to the
// current state is ignored, so callers can commit generously (e.g. on every
// pointerup) without filling the history with no-ops.

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export class UndoStack {
    constructor({ limit = 100 } = {}) {
        this.limit = Math.max(2, limit | 0);
        this.reset(undefined);
    }

    /** Starts a new history with `state` as the base (nothing to undo). */
    reset(state) {
        this.states = state === undefined ? [] : [JSON.stringify(state)];
        this.index = this.states.length - 1;
    }

    /** Records `state` as the newest step. Returns true when it was new. */
    commit(state) {
        const s = JSON.stringify(state);
        if (this.index >= 0 && this.states[this.index] === s) return false;
        this.states.length = this.index + 1; // drop the redo branch
        this.states.push(s);
        if (this.states.length > this.limit) this.states.shift();
        this.index = this.states.length - 1;
        return true;
    }

    get canUndo() { return this.index > 0; }
    get canRedo() { return this.index >= 0 && this.index < this.states.length - 1; }

    undo() { if (!this.canUndo) return undefined; this.index--; return JSON.parse(this.states[this.index]); }
    redo() { if (!this.canRedo) return undefined; this.index++; return JSON.parse(this.states[this.index]); }
    current() { return this.index >= 0 ? JSON.parse(this.states[this.index]) : undefined; }
}

/** Ctrl/Cmd+Z → 'undo', Ctrl/Cmd+Shift+Z or Ctrl+Y → 'redo', else null. */
export function undoKey(e) {
    if (!e || !(e.ctrlKey || e.metaKey) || e.altKey) return null;
    const k = String(e.key || '').toLowerCase();
    if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (k === 'y' && !e.shiftKey) return 'redo';
    return null;
}

export { clone as cloneState };
