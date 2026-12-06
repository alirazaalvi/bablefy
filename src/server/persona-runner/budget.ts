import type { Llm, LlmRequest } from "@/server/ai/llm";
export interface Budget { maximumUsd:number; inputUsdPerMillion:number; outputUsdPerMillion:number }
/** Reserves a conservative byte-based token upper bound. Rates must be supplied by the operator. */
export function budgetedModel(provider:Llm, budget:Budget): Llm & {reservedUsd():number} {
  if (![budget.maximumUsd,budget.inputUsdPerMillion,budget.outputUsdPerMillion].every(value=>Number.isFinite(value) && value > 0)) throw new Error("Invalid model budget");
  let reserved = 0;
  return {
    reservedUsd:()=>reserved,
    async complete(request:LlmRequest) {
      if (!Number.isInteger(request.maxTokens) || !request.maxTokens || request.maxTokens <= 0) throw new Error("A model output limit is required");
      const inputBytes = new TextEncoder().encode(request.system + request.user).length + 1024;
      const cost = (inputBytes * budget.inputUsdPerMillion + request.maxTokens * budget.outputUsdPerMillion) / 1_000_000;
      if (reserved + cost > budget.maximumUsd) throw new Error("Model budget exceeded");
      reserved += cost;
      return provider.complete(request);
    },
  };
}
