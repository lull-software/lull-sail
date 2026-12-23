import { describe, expect, it } from 'vitest';
import { after } from '../src/core/phrases.ts';

describe('what was said after an order that is already carried out', () => {
	it.each([
		['Turn it up.', 'Turn it up, and open Firefox.', 'and open Firefox.'],
		['Turn it up.', 'turn it up', ''],
		['Turn it up', 'Turn it up, a bit.', 'a bit.'],
		['Turn it up.', 'Turn it down and open Firefox.', 'Turn it down and open Firefox.'],
		['Turn it up a lot.', 'Turn it up', 'Turn it up']
	])('%s then %s', (start, text, rest) => expect(after(start, text)).toBe(rest));
});
