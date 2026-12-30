import {
  validateInventoryRequest
} from "../../business/validation.mjs";

import { liveCounterEnabled } from "../../inventory/live-counter.mjs";

export function routeIntents(result, env) {
  const actions = [];
  const inventoryRequests = [];
  const clarifications = [];

  let ending = false;
  for (const item of result.intents) {
    switch (item.intent) {

      case "CHECK_INVENTORY": {
        if (!liveCounterEnabled(env)) {
          if (!actions.some(a=>a.type==="COUNTER_PAUSED")) actions.push({type:"COUNTER_PAUSED"});
          break;
        }
        if (!item.flavor) {
          clarifications.push({
            type: "ASK_FLAVOR",
            quantity: item.quantity,
            dollarAmount: item.dollarAmount,
          });

          break;
        }

        // One is the minimum availability threshold when the caller only wants a count.
        const exact = result.exactCounts && !item.quantity && !item.dollarAmount;
        const validated = validateInventoryRequest(exact ? { ...item, quantity: 1 } : item);

        if (!validated.valid) {
            clarifications.push({
            type:
                validated.reason === "MISSING_QUANTITY"
                ? "ASK_QUANTITY"
                : validated.reason,
            flavor: item.flavor,
            });

            break;
        }

        inventoryRequests.push({
            flavor: validated.flavor,
            quantity: validated.quantity,
            ...(exact ? { needsExactCount: true } : {}),
            dollarAmount: validated.dollarAmount,
        });

        break;
      }
      case "BUSINESS_HOURS":
        actions.push({
          type: "GET_HOURS",
          day: item.day ?? "today",
        });
        break;

      case "MENU":
        actions.push({
          type: "GET_MENU",
        });
        break;

      case "PRICING":
        actions.push({
          type: "GET_PRICING",
          flavor: item.flavor,
          quantity: item.quantity,
          dollarAmount: item.dollarAmount,
        });
        break;
        
      case "TRANSFER":
        actions.push({
          type: "REQUEST_TRANSFER",
        });
        break;

      case "RESERVATION":
        actions.push({
          type: "EXPLAIN_PREPAYMENT",
        });
        break;

      case "REWARDS_BALANCE":
        actions.push({
          type: "VERIFY_CUSTOMER",
        });
        break;

      case "GOODBYE":
        ending = true;
        break;

      case "GENERAL":
        actions.push({
          type: "GENERAL_CONVERSATION",
        });
        break;

      default:
        clarifications.push({
          type: "CLARIFY_REQUEST",
        });
    }
  }

  if (
    inventoryRequests.length > 0 &&
    clarifications.length === 0
  ) {
    actions.push({
      type: "CHECK_STOCK",
      items: inventoryRequests,
    });
  }

  if (ending) actions.push({type:"END_CALL"});
  return {
    actions,
    clarifications,
    inventoryRequests,
  };
}