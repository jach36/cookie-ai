import { createInventoryRequest } from "../../inventory/requests/requests.mjs";
import { enqueueRequest } from "../../inventory/requests/repository.mjs";
import {
  getBusinessHours,
  getBusinessStatus,
} from "../../business/hours.mjs";
import { getPricing } from "../../business/pricing.mjs";
import { MENU, BUSINESS_RULES } from "../../business/menu.mjs";
import {
  evaluateInventory,
} from "../../inventory/service.mjs";

export async function executeAction(action, now = new Date(), db = null, callId = null, inventoryNow = now) {
  switch (action.type) {

    case "GET_HOURS": {
      const data = getBusinessHours(action.day ?? "today", now);

      if (!data) {
        return {
          type: action.type,
          success: false,
          reason: "UNKNOWN_DAY",
          day: action.day,
        };
      }

      return {
        type: action.type,
        success: true,
        data,
      };
    }

    case "GET_MENU":
      return {
        type: action.type,
        success: true,
        data: MENU,
      };

    case "GET_PRICING": {
      const pricing = getPricing({
        flavor: action.flavor,
        quantity: action.quantity,
        dollarAmount: action.dollarAmount,
      });

      return {
        type: action.type,
        success: pricing.success,
        data: pricing,
      };
    }

    case "COUNTER_PAUSED":
      return {type:action.type, success:false};

    case "CHECK_STOCK": {
      const business = getBusinessStatus(now);

      if (!business.isOpen) {
        return {
          type: action.type,
          success: false,
          reason: business.status,
          data: business,
        };
      }

      const availability = await evaluateInventory(
        db,
        action.items,
        inventoryNow.getTime()
      );

      if (action.forceConfirmation && db && callId) {
        availability.results = action.items.map(({ flavor }) => ({ flavor, status: "NEEDS_CONFIRMATION" }));
        availability.confirmationRequired = availability.results;
        availability.requiresEmployee = true;
      }
      let requestId = null;
      if (db && callId && availability.requiresEmployee) {
        const nowMs = inventoryNow.getTime();
        const request = createInventoryRequest({ ...availability, items: action.items }, nowMs);
        requestId = await enqueueRequest(db, { ...request, callId, now: nowMs });
      }

      return {
        type: action.type,
        success: true,
        requestId,
        status: availability.requiresEmployee
          ? "AWAITING_EMPLOYEE"
          : "CACHE_AVAILABLE",
        data: {
          ...availability,
          items: action.items,
          closingSoon: business.closingSoon,
          minutesUntilClosing: business.minutesUntilClosing,
        },
      };
    }

    case "EXPLAIN_PREPAYMENT":
      return {
        type: action.type,
        success: true,
        data: {
          requiresPrepayment:
            BUSINESS_RULES.requiresPrepaymentForHold,
        },
      };

    case "REQUEST_TRANSFER":
      return {
        type: action.type,
        success: false,
        reason: "TRANSFER_NOT_CONFIGURED",
      };

    case "VERIFY_CUSTOMER":
      return {
        type: action.type,
        success: false,
        reason: "VERIFICATION_NOT_CONFIGURED",
      };

    case "GENERAL_CONVERSATION":
      return {
        type: action.type,
        success: true,
      };

    case "END_CALL":
      return {
        type: action.type,
        success: true,
        endCall: true,
      };

    default:
      return {
        type: action.type,
        success: false,
        reason: "UNSUPPORTED_ACTION",
      };
  }
}

export async function executeTools(
  routedResult,
  now = new  Date(),
  db = null,
  callId = null,
  inventoryNow = now
) {
  const results = [];

  for (const action of routedResult.actions) {
    try {
      const result = await executeAction(action, now, db, callId, inventoryNow);

      results.push(result);

      if (result.endCall) {
        break;
      }

    } catch (error) {
      console.error("Tool execution failed:", error.message);

      results.push({
        type: action.type,
        success: false,
        reason: "TOOL_EXECUTION_FAILED",
      });
    }
  }

  return {
    results,
    clarifications: routedResult.clarifications,
    inventoryRequests: routedResult.inventoryRequests,
  };
}