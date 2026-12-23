/*
 * ioBroker.sayit as speech output: its voices are the entries of the language list ("engine") in its settings.
 */

/**
 * The options of the select field `key` anywhere in a jsonConfig (the first one found).
 *
 * @param config parsed jsonConfig.json of an adapter
 * @param key name of the field
 */
export function findSelectOptions(config: unknown, key: string): Array<{ value: string; label: string }> {
    const stack: unknown[] = [config];
    while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') {
            continue;
        }
        const field = (node as Record<string, unknown>)[key] as { type?: unknown; options?: unknown } | undefined;
        if (field && typeof field === 'object' && field.type === 'select' && Array.isArray(field.options)) {
            return field.options
                .map(o => o as { value?: unknown; label?: unknown })
                .filter(o => typeof o.value === 'string' && o.value !== '')
                .map(o => ({
                    value: o.value as string,
                    label:
                        typeof o.label === 'string' && o.label
                            ? `${o.label} (${o.value as string})`
                            : (o.value as string),
                }));
        }
        stack.push(...Object.values(node as Record<string, unknown>));
    }
    return [];
}
