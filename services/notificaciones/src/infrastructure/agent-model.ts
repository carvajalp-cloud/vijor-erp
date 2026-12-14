import Anthropic from "@anthropic-ai/sdk";
import { Inject, Injectable } from "@nestjs/common";
import { ENV } from "@vijor/service-kit";
import { z } from "zod";

import { AGENT_ACTIONS, type AgentAction } from "../domain/agent.js";

import type { NotificacionesEnv } from "./adapters.js";

export interface AgentTurnInput {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
}
export interface AgentTurnOutput {
  texto: string;
  accion: AgentAction;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
}

const answer = z.object({ texto: z.string(), accion: z.enum(AGENT_ACTIONS) });

/** Phase O3.5: one Claude call per customer message, JSON out (structured outputs). Swappable in tests. */
@Injectable()
export class AgentModel {
  private client: Anthropic | undefined;
  constructor(@Inject(ENV) private readonly env: NotificacionesEnv) {}

  get configured(): boolean {
    return !!this.env.ANTHROPIC_API_KEY;
  }

  async turn(input: AgentTurnInput): Promise<AgentTurnOutput> {
    this.client ??= new Anthropic({ apiKey: this.env.ANTHROPIC_API_KEY, timeout: 30_000, maxRetries: 2 });
    const res = await this.client.messages.create({
      model: this.env.AGENT_MODEL,
      max_tokens: 1024,
      system: input.system,
      messages: input.messages,
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: { texto: { type: "string" }, accion: { type: "string", enum: [...AGENT_ACTIONS] } },
            required: ["texto", "accion"],
            additionalProperties: false,
          },
        },
      },
    });
    if (res.stop_reason === "refusal") return { texto: "", accion: "pasar_a_persona", usage: res.usage };
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const parsed = answer.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error("agent: invalid model output");
    return { ...parsed.data, usage: res.usage };
  }
}
