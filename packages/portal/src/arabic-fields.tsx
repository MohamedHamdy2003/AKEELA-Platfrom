import type { ReactNode, FormEvent } from 'react';
import { translateFieldReason } from './error-messages';
import { FieldMessagesContext } from './ui';

function control(event: FormEvent<HTMLDivElement>) {
  const target = event.target;
  return target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLTextAreaElement
    ? target
    : null;
}

export function localizeFieldMessages(
  name: string,
  messages: string[],
): string[] {
  return messages.map((reason) => translateFieldReason(name, reason));
}

export function ArabicFields({
  children,
  messages = localizeFieldMessages,
}: {
  children: ReactNode;
  messages?: (name: string, messages: string[]) => string[];
}) {
  return (
    <FieldMessagesContext.Provider value={messages}>
      <div
        lang="ar"
        dir="rtl"
        onInputCapture={(event) => control(event)?.setCustomValidity('')}
        onChangeCapture={(event) => control(event)?.setCustomValidity('')}
        onInvalidCapture={(event) => {
          const input = control(event);
          if (!input) return;
          input.setCustomValidity(
            input.validity.valueMissing
              ? 'هذا الحقل مطلوب.'
              : messages(input.name || ('type' in input ? input.type : ''), [
                  'invalid',
                ])[0]!,
          );
        }}
      >
        {children}
      </div>
    </FieldMessagesContext.Provider>
  );
}
