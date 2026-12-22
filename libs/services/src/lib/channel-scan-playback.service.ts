import { Injectable } from '@angular/core';

export interface InterruptedPlayback {
    sessionId: string;
    resume: () => void;
}

type Interrupt = () => InterruptedPlayback | undefined;

/** Only a user-requested single-channel scan can borrow a live player's slot. */
@Injectable({ providedIn: 'root' })
export class ChannelScanPlayback {
    private readonly players = new Set<Interrupt>();

    register(interrupt: Interrupt): () => void {
        this.players.add(interrupt);
        return () => this.players.delete(interrupt);
    }

    interrupt(): InterruptedPlayback | undefined {
        for (const player of [...this.players].reverse()) {
            const playback = player();
            if (playback) return playback;
        }
        return undefined;
    }
}
