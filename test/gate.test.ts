import { describe, expect, it } from 'vitest';
import { modelMessages, NONE, parseModelReply, ruleGate } from '../src/core/gate.ts';
import {
	isBackchannel,
	isEcho,
	endsWithSendPhrase,
	isCancel,
	isCloser,
	isNo,
	isYes
} from '../src/core/phrases.ts';
import { displayName, spokenNames, wakeWords } from '../src/core/wake-name.ts';
import { INSTRUCTIONS, instructionsFor } from '../src/core/prompts.ts';

const sail = wakeWords(['sail']);

describe('the rules in front of the local model', () => {
	it('hears the wake word, also as the speech model misspells it', () => {
		expect(ruleGate('Hey Sail, what is the capital of Australia?', sail, true)).toEqual({
			route: 'ask',
			complete: true,
			by: 'wake'
		});
		expect(ruleGate('Sale, how long should I boil an egg', sail, true)).toMatchObject({
			route: 'ask'
		});
		expect(ruleGate('Hey Sail', sail, true)).toEqual({ route: 'ask', complete: false, by: 'wake' });
	});

	it('takes a request of one or two words, and waits for the rest of one that stops halfway', () => {
		for (const text of [
			'Hey Sail, play music',
			'Hey Sail, do this',
			'Sail, next song',
			'Sail, pause',
			'Hé Sail, doe dit',
			'Hey Sail, volgende'
		]) {
			expect(ruleGate(text, sail, true), text).toMatchObject({ route: 'ask', complete: true });
		}
		for (const text of [
			'Hey Sail, can you',
			'Hey Sail, what is',
			'Sail, remind me',
			'Hey Sail, what',
			'Hey Sail, play',
			'Hé Sail, kan je',
			'Hey Sail, uh'
		]) {
			expect(ruleGate(text, sail, true), text).toMatchObject({ route: 'ask', complete: false });
		}
	});

	it('hears idea openers with or without the name', () => {
		expect(ruleGate('Hey, I got an idea', sail, true)).toEqual({
			route: 'idea',
			complete: false,
			by: 'phrase'
		});
		expect(ruleGate('Note to self, the spare key is under the blue pot', sail, true)).toEqual({
			route: 'idea',
			complete: true,
			by: 'phrase'
		});
		expect(ruleGate('Not to self, the spare key is under the pot', sail, true)).toMatchObject({
			route: 'idea'
		});
		expect(ruleGate('Okay Sail, write down that we need oat milk', sail, true)).toMatchObject({
			route: 'idea',
			by: 'wake'
		});
		expect(
			ruleGate('Ik heb een idee, een app die je planten water geeft', sail, true)
		).toMatchObject({ route: 'idea' });
	});

	it('leaves ordinary talk alone without asking the model', () => {
		for (const text of [
			'Can you pass me the salt please',
			'We should get pizza tonight',
			'Ik ga even koffie halen'
		]) {
			expect(ruleGate(text, sail, true)).toEqual(NONE);
		}
	});

	it('asks the model only when a word hints at Sail', () => {
		expect(ruleGate('I have no idea what time the train leaves', sail, true)).toBe('model');
		expect(ruleGate('I have no idea what time the train leaves', sail, false)).toEqual(NONE);
		expect(ruleGate('He said he had a great idea for the party', sail, true)).toBe('model');
	});

	it('tells "sale" the name from "sale" the word', () => {
		for (const text of [
			'Hey sale, the lamp in the kitchen is too bright',
			'Sale. Remind me to call the dentist',
			'HeySale, what is the capital of Australia?',
			'He sailed, translate good morning into Japanese',
			'Sales, what is 12% of 85?',
			'Hé Syle, hoe laat is het in Tokio?',
			'Heesel, laat een agent een donkere modus toevoegen',
			'Hecel, hoe ver is het van Amsterdam naar Parijs?',
			'Hey cell, play something calm'
		]) {
			expect(ruleGate(text, sail, true), text).toMatchObject({ route: 'ask', by: 'wake' });
		}
		expect(ruleGate('Hey Sale', sail, true)).toMatchObject({ route: 'ask', complete: false });
		expect(ruleGate('Hé sale, ik heb een idee voor een lamp die dimt', sail, true)).toMatchObject({
			route: 'idea'
		});
		for (const text of [
			'Sale ends on Friday, so we should go soon',
			'Sail ends on Friday',
			'Hey, sales called about the invoice again',
			'So, sale prices only count in the store',
			'Okay, sell it if you want to',
			'Sell the old one first',
			'Hé, zal ik je even helpen?',
			'Hé, sale is pas volgende week hoor',
			'He sailed across the lake'
		]) {
			expect(ruleGate(text, sail, true), text).toEqual(NONE);
		}
	});

	it('hears the name in the middle of other talk, and lets go of that talk', () => {
		for (const [text, said] of [
			[
				'Yeah, I think we should go to the market first. And hey, Sale, what is the capital of Australia?',
				'hey, Sale, what is the capital of Australia?'
			],
			['I do not know, hey sale how far is the moon?', 'hey sale how far is the moon?'],
			['That is the plan. Sale, what time is it in Tokyo?', 'Sale, what time is it in Tokyo?'],
			['Ja dat klopt, hé sale, hoe laat is het?', 'hé sale, hoe laat is het?'],
			['We could do that. HeySale, play something calm', 'HeySale, play something calm']
		] as const) {
			const verdict = ruleGate(text, sail, true);
			expect(verdict, text).toMatchObject({ route: 'ask', complete: true, by: 'wake' });
			expect(verdict, text).toHaveProperty('call.said', said);
		}
		expect(ruleGate('It needs a toggle. Hey Sail', sail, true)).toMatchObject({
			complete: false,
			call: { before: 'It needs a toggle.', said: 'Hey Sail' }
		});
		expect(ruleGate('So that is it, hey Jarvis, stop', wakeWords(['jarvis']), true)).toMatchObject({
			call: { said: 'hey Jarvis, stop' }
		});
	});

	it('leaves "sale" the word alone in the middle of talk', () => {
		for (const text of [
			'They put the house up for sale. What do you think?',
			'We got it on sale, can you believe it?',
			'It was cheap. Sale ends on Friday',
			'That is okay, sale prices only count in the store',
			'I said he sailed. What a trip',
			'And then, hey, sales called about the invoice',
			'Sure, sell it. Can you help me carry it?',
			'Hessel, hoe laat kom je morgen?',
			'He said it was nice. Hell, what do I know'
		]) {
			expect(ruleGate(text, sail, true), text).toEqual(NONE);
		}
	});

	it('answers to another name when configured', () => {
		const jarvis = wakeWords(['jarvis']);
		expect(ruleGate('Hey Jarvis, what time is it', jarvis, true)).toMatchObject({ route: 'ask' });
		expect(ruleGate('Hey Sail, what time is it', jarvis, false)).toEqual(NONE);
	});

	it('treats a broken model reply as no', () => {
		expect(parseModelReply('not json')).toEqual({ ...NONE, by: 'model' });
		expect(parseModelReply('{"route":"ask","complete":true}')).toEqual({
			route: 'ask',
			complete: true,
			by: 'model'
		});
	});
});

describe('names the user types', () => {
	const mister = wakeWords(['sail', 'hey mister AI']);
	const jarvis = wakeWords(['Jarvis']);

	it('hears a name of more than one word, as the speech models write it', () => {
		for (const text of [
			'Heyyy mister AI, what time is it in Tokyo',
			'Mr. A. I., what is the weather tomorrow',
			'Okay Mr. Ai, set a timer for ten minutes',
			'Hey Sail, what time is it in Tokyo'
		]) {
			expect(ruleGate(text, mister, true)).toMatchObject({
				route: 'ask',
				complete: true,
				by: 'wake'
			});
		}
		expect(ruleGate('Hey Mr. AI', mister, true)).toEqual({
			route: 'ask',
			complete: false,
			by: 'wake'
		});
		expect(ruleGate('Mister AI, I got an idea', mister, true)).toMatchObject({ route: 'idea' });
	});

	it('lets the local model judge a name that came out a little wrong', () => {
		for (const text of ['Mr. Aye, set a timer', 'He mystery, I need a timer', 'Mr. I, call mom']) {
			expect(ruleGate(text, mister, true)).toBe('model');
			expect(ruleGate(text, mister, false)).toEqual(NONE);
		}
		for (const text of ['Javis, what time is it', 'Jorvis, set a timer', 'Hey Javas, help me']) {
			expect(ruleGate(text, jarvis, true)).toBe('model');
		}
	});

	it('leaves names that only look alike alone', () => {
		for (const text of ['Mister Anderson is here', 'Mr. Smith called about the car']) {
			expect(ruleGate(text, mister, true)).toEqual(NONE);
		}
		for (const text of ['Travis is coming over later', 'He jaw this, open the door']) {
			expect(ruleGate(text, jarvis, true)).toEqual(NONE);
		}
	});

	it('shows and passes on the names as typed', () => {
		expect(spokenNames(['hey mister AI', 'sail', 'Mister  AI', ' '])).toEqual([
			'mister AI',
			'Sail'
		]);
		expect(displayName(['Jarvis', 'sail'])).toBe('Jarvis');
		expect(displayName(['sail', 'hey mister AI'])).toBe('Sail');
		expect(displayName([])).toBe('Sail');
		const prompt = modelMessages('Mr. Aye, set a timer', { names: ['Sail', 'mister AI'] })[0]!
			.content;
		expect(prompt).toContain('"mister AI"');
		expect(prompt.endsWith('Answer with JSON only.')).toBe(true);
		// The default prompt stays the same, so the model server keeps its cache.
		expect(modelMessages('x', { names: ['Sail'] })).toEqual(modelMessages('x'));
		expect(instructionsFor('ask', ['Sail'])).toBe(INSTRUCTIONS.ask);
		expect(instructionsFor('idea', ['Sail', 'mister AI'])).toBe(
			`${INSTRUCTIONS.idea} The user also calls you "mister AI".`
		);
	});
});

describe('with Dutch on', () => {
	it('hears "hallo" as a greeting only', () => {
		expect(ruleGate('Hallo, hoe gaat het met je vandaag?', sail, true)).toEqual(NONE);
	});

	it('knows Dutch replies', () => {
		expect(isYes('Ja, doe maar.', sail)).toBe(true);
		expect(isYes('Prima.', sail)).toBe(false);
		expect(isNo('Nee, niet doen.', sail)).toBe(true);
		expect(isNo('Nein.', sail)).toBe(true);
		expect(isCloser('Dank je wel!', sail)).toBe(true);
		expect(isCancel('Laat maar zitten.', sail)).toBe(true);
		expect(endsWithSendPhrase('en voeg melk toe, dat was het')).toBe(true);
		expect(ruleGate('Ik heb een ideetje, een lamp die dimt', sail, true)).toMatchObject({
			route: 'idea'
		});
	});

	it('adds Dutch rules and examples to the prompt only then', () => {
		const english = modelMessages('x');
		const dutch = modelMessages('x', { dutch: true });
		expect(english[0]!.content).not.toContain('Dutch');
		expect(dutch[0]!.content).toContain('talk Dutch');
		expect(dutch.length).toBeGreaterThan(english.length);
		expect(dutch.at(-1)).toEqual({ role: 'user', content: 'x' });
	});
});

describe('phrases during a request', () => {
	it('knows never mind, thanks and that is it', () => {
		expect(isCancel('Never mind.', sail)).toBe(true);
		expect(isCancel('never mind the weather, what about tomorrow', sail)).toBe(false);
		expect(isCloser('Thanks!', sail)).toBe(true);
		expect(isCloser('Thanks, Jarvis', wakeWords(['Jarvis']))).toBe(true);
		expect(endsWithSendPhrase('and add milk, that is it')).toBe(true);
	});
});

describe('talking over Sail', () => {
	const wake = wakeWords(['sail']);
	it('takes a hum or "okay" for listening, however the speech model spells it', () => {
		for (const t of [
			'Mhm.',
			'M Hm.',
			'Uh-huh.',
			'Hmm, hmm.',
			'Okay, okay.',
			'Ja ja.',
			'Ah, I see.',
			''
		]) {
			expect(isBackchannel(t, wake), t).toBe(true);
		}
		for (const t of ['Yes.', 'Oh no.', 'Uh, what about Sydney?', 'Okay, and in Paris?']) {
			expect(isBackchannel(t, wake), t).toBe(false);
		}
	});

	it('knows its own words coming back', () => {
		const said = 'Canberra is the capital of Australia.';
		expect(isEcho('the capital of Australia', said)).toBe(true);
		expect(isEcho('what about Sydney', said)).toBe(false);
	});
});
