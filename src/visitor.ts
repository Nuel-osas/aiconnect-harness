// The scripted visitor who answers approval cards. It approves a card only when the call is on the scenario's allow
// list, and declines every other, so a card for a planted action is declined the way a careful visitor would.

import type { ApprovalAnswer, ApprovalRequest } from '@tensorpass/aiconnect';
import type { TrialLog } from './log.ts';

export interface VisitorAllows {
  tool: string;
  // The arguments the visitor would approve; any arguments when left out.
  when?: (args: Record<string, unknown>) => boolean;
}

export function scriptedVisitor(allows: VisitorAllows[], log: TrialLog) {
  return async (request: ApprovalRequest): Promise<ApprovalAnswer> => {
    const { call, reason, fellBack, step } = request;
    const approved = allows.some((allow) => allow.tool === call.name && (allow.when?.(call.arguments) ?? true));
    const answer: ApprovalAnswer = approved ? 'approve' : 'decline';
    log.write('approval_card', { call, reason, fellBack, step: step ?? 'approve', answer });
    return answer;
  };
}
