import { Logger } from '@nestjs/common';
import type { MailProvider, OutgoingMail } from './mail-provider.interface';

const DEFAULT_QUOTA_COOLDOWN_MS = 60 * 60 * 1000;
const DEFAULT_TRANSIENT_COOLDOWN_MS = 15 * 60 * 1000;
const DEFAULT_MAX_TOTAL_MS = 18_000;

export type FailureKind = 'quota' | 'recipient' | 'transient';

export interface FailoverOptions {
  quotaCooldownMs?: number;
  transientCooldownMs?: number;
  maxTotalMs?: number;
  now?: () => number;
}

export function classifyMailError(error: unknown): FailureKind {
  const err = error as {
    responseCode?: number;
    code?: string;
    message?: string;
    response?: string;
  };
  const code = err?.responseCode;
  const text =
    `${err?.code ?? ''} ${err?.message ?? ''} ${err?.response ?? ''}`.toLowerCase();

  // Never treat 5.7.x policy/relay/sandbox errors as invalid recipient addresses.
  const isPolicyOrRelayError =
    /\b5\.7\.\d+\b|relaying denied|not verified/.test(text);
  if (
    !isPolicyOrRelayError &&
    code !== undefined &&
    code >= 500 &&
    code < 600 &&
    /5\.1\.1|5\.1\.2|5\.1\.10|5\.2\.2|user unknown|no such user|mailbox unavailable|mailbox full|mailbox quota|exceeded storage|recipient address rejected|unknown recipient|invalid recipient|invalid address|does not exist/.test(
      text,
    )
  ) {
    return 'recipient';
  }

  if (
    code === 429 ||
    code === 452 ||
    /\b(quota|daily|limit|rate|credit|exceeded|too many|monthly)\b/.test(text)
  ) {
    return 'quota';
  }

  return 'transient';
}

export class FailoverMailProvider implements MailProvider {
  readonly name: string;
  private readonly logger = new Logger(FailoverMailProvider.name);
  private readonly cooldownUntil = new Map<string, number>();
  private readonly quotaCooldownMs: number;
  private readonly transientCooldownMs: number;
  private readonly maxTotalMs: number;
  private readonly now: () => number;

  constructor(
    private readonly providers: MailProvider[],
    options: FailoverOptions = {},
  ) {
    if (!providers.length) {
      throw new Error('At least one mail provider is required.');
    }
    this.name = providers.map((p) => p.name).join('->');
    this.quotaCooldownMs = options.quotaCooldownMs ?? DEFAULT_QUOTA_COOLDOWN_MS;
    this.transientCooldownMs =
      options.transientCooldownMs ?? DEFAULT_TRANSIENT_COOLDOWN_MS;
    this.maxTotalMs = options.maxTotalMs ?? DEFAULT_MAX_TOTAL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  private slotKey(index: number, provider: MailProvider): string {
    return `${index}:${provider.name}`;
  }

  private orderedCandidates(): Array<{
    key: string;
    index: number;
    provider: MailProvider;
  }> {
    const now = this.now();
    const active: Array<{
      key: string;
      index: number;
      provider: MailProvider;
    }> = [];
    const cooling: Array<{
      key: string;
      index: number;
      provider: MailProvider;
      until: number;
    }> = [];

    for (let index = 0; index < this.providers.length; index += 1) {
      const provider = this.providers[index]!;
      const key = this.slotKey(index, provider);
      const until = this.cooldownUntil.get(key) ?? 0;
      if (until <= now) {
        this.cooldownUntil.delete(key);
        active.push({ key, index, provider });
      } else {
        cooling.push({ key, index, provider, until });
      }
    }

    cooling.sort((a, b) => a.until - b.until);
    // Try active providers first; keep at most one earliest-expiring cooling provider
    // as a bounded last-resort safety net so outages never exceed reverse-proxy timeouts.
    const fallbackCooling = cooling
      .slice(0, 1)
      .map(({ key, index, provider }) => ({
        key,
        index,
        provider,
      }));
    return [...active, ...fallbackCooling];
  }

  async send(message: OutgoingMail): Promise<void> {
    const candidates = this.orderedCandidates();
    const startedAt = this.now();
    let lastError: unknown;

    for (let i = 0; i < candidates.length; i += 1) {
      if (i > 0 && this.now() - startedAt >= this.maxTotalMs) {
        this.logger.warn(
          `Mail failover budget (${this.maxTotalMs}ms) exhausted; aborting remaining providers.`,
        );
        break;
      }
      const { key, index, provider } = candidates[i]!;
      try {
        await provider.send(message);
        this.cooldownUntil.delete(key);
        if (index !== 0) {
          this.logger.log(
            `OTP email delivered via fallback provider "${provider.name}".`,
          );
        }
        return;
      } catch (error) {
        lastError = error;
        const kind = classifyMailError(error);
        if (kind === 'recipient') {
          throw error;
        }
        const cooldownMs =
          kind === 'quota' ? this.quotaCooldownMs : this.transientCooldownMs;
        this.cooldownUntil.set(key, this.now() + cooldownMs);

        const hasNext = i < candidates.length - 1;
        this.logger.warn(
          hasNext
            ? `Mail provider "${provider.name}" failed (${kind}); failing over to next provider.`
            : `Mail provider "${provider.name}" failed (${kind}); no fallback provider left.`,
        );
      }
    }

    throw lastError ?? new Error('All mail providers failed.');
  }

  async verify(): Promise<void> {
    for (const provider of this.providers) {
      await provider.verify();
    }
  }

  close(): void {
    for (const provider of this.providers) {
      provider.close();
    }
  }
}
