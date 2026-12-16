import { NextResponse } from "next/server";
import { isPasswordQueueFull } from "@/lib/password-hash";

/**
 * SPEED-AND-HARDEN-1: too many password checks are waiting (lib/password-hash.ts): the route answers 503 with its own
 * existing "service not available, try again soon" text instead of waiting or failing. Every other error is passed on.
 */
export function answerWhenPasswordQueueIsFull<Args extends unknown[]>(handler: (...args: Args) => Promise<Response>, message: string) {
  return async (...args: Args): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      if (!isPasswordQueueFull(error)) throw error;
      return NextResponse.json({ error: message }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "5" } });
    }
  };
}
