// Everything the core makes of one sentence, in TypeScript. sentences.fret does the same in Fret.
import { NONE, parseModelReply, ruleGate } from '../../src/core/gate.ts';
import { isForSail, modelText, requestIn } from '../../src/core/intent.ts';
import { tasksAsk } from '../../src/core/lookup/tasks.ts';
import { timeAsk } from '../../src/core/lookup/time.ts';
import { weatherAsk } from '../../src/core/lookup/weather.ts';
import { clip, noteTitle } from '../../src/core/messages.ts';
import { withoutTheName } from '../../src/core/orders/command.ts';
import { orderIn, shortOrder, steersMusic } from '../../src/core/orders/heard.ts';
import { appIn } from '../../src/core/orders/open-app.ts';
import { partsOfRequest, together } from '../../src/core/orders/parts.ts';
import { percentIn, readPercent } from '../../src/core/orders/percent.ts';
import { quickCommand } from '../../src/core/orders/rules.ts';
import { namesMusic, songQuestion } from '../../src/core/orders/song.ts';
import * as phrases from '../../src/core/phrases.ts';
import { isWelcomeRequest } from '../../src/core/prompts.ts';
import { heardPhrase, meantPhrase, needsName } from '../../src/core/routines/phrase.ts';
import { parseRoutines, plainPhrase } from '../../src/core/routines/routine.ts';
import { guideWord, saidBySail } from '../../src/core/routines/steering.ts';
import { guessCategory, wordsIn } from '../../src/core/servers/categories.ts';
import { readsByName } from '../../src/core/servers/check.ts';
import { serverName } from '../../src/core/servers/pasted.ts';
import * as spoken from '../../src/core/spoken.ts';
import { after, normalize, words } from '../../src/core/text.ts';
import { timerHeard } from '../../src/core/timers/heard.ts';
import { timerOrder } from '../../src/core/timers/order.ts';
import { timeIn } from '../../src/core/timers/spoken-time.ts';
import * as names from '../../src/core/wake-name.ts';
import { isWakeUp } from '../../src/core/wakeup.ts';

export interface SentenceInput {
	text: string;
	before: string;
	names: string[];
	chances: number[];
	silence: number;
	begun: boolean;
	routines: unknown;
}

/** Stands in for the model that says how alike two sentences are. */
export const alike = (text: string, all: readonly string[]): number[] =>
	all.map((p) => ([...(text + p)].reduce((sum, c) => sum + c.codePointAt(0)!, 0) % 40) / 40);

const APPS = [
	'Firefox',
	'Lull Music',
	'Files',
	'VS Code',
	'The GIMP',
	'Files Manager',
	'GIMP',
	'GIMP'
].map((name) => ({ name }));

export function sentence({ text: s, before, chances, silence, ...input }: SentenceInput): unknown {
	const wake = names.wakeWords(input.names);
	const routines = parseRoutines(input.routines, []);
	const n = normalize(s);
	const gate = (model: boolean, room: { quiet: boolean; before: string } | null) => {
		const verdict = ruleGate(s, wake, model, room);
		return verdict === 'model' ? null : verdict;
	};
	const app = appIn(APPS, s);
	const first = input.begun ? { text: before, silenceMs: silence } : null;
	return {
		normalize: n,
		words: words(s),
		after: [after('hey sail', s), after(s.split(' ').slice(0, 2).join(' '), s), after(s, before)],
		nameWords: names.nameWords(s),
		findWake: names.findWake(s, wake)?.rest,
		findLaterWake: names.findLaterWake(s, wake),
		hasHint: names.hasHint(s, wake),
		withoutName: names.withoutName(s, wake),
		names: names.spokenNames([s, before]),
		display: names.displayName([s]),
		namedSo: names.findWake(`hey ${s} ${before}`, names.wakeWords([s]))?.rest,
		gate: gate(true, null),
		gateInRoom: gate(false, { quiet: true, before }),
		gateInTalk: gate(false, { quiet: false, before: '' }),
		model: parseModelReply(s) ?? NONE,
		wakeUp: isWakeUp(s, wake, true),
		wakeUpInTalk: isWakeUp(s, wake, false),
		cancel: phrases.isCancel(s, wake),
		hush: phrases.isHush(s, wake),
		endsInHush: phrases.endsInHush(s, before),
		listening: phrases.isBackchannel(s, wake),
		echo: phrases.isEcho(s, before),
		echoOfMore: phrases.isEcho(s.slice(0, 30), `${before} ${s}`),
		closer: phrases.isCloser(s, wake),
		yes: phrases.isYes(s, wake),
		no: phrases.isNo(s, wake),
		choice: phrases.pickedChoice(s, wake),
		send: phrases.endsWithSendPhrase(s),
		lang: spoken.languageOf(s),
		langElse: spoken.languageOf(s, 'nl'),
		plain: spoken.plainSpeech(s),
		speakEn: spoken.speakable(s, 'en'),
		speakNl: spoken.speakable(s, 'nl'),
		sentences: spoken.sentences(s),
		readable: spoken.readable(`${before} ${s}`, false),
		readableDone: spoken.readable(`${s}\n${before}`, true),
		quiet: spoken.quietReply(s),
		notForSail: spoken.isNotForSail(s),
		quick: quickCommand(s, wake),
		short: shortOrder(s, wake, () => chances),
		steersMusic: steersMusic(chances, s),
		request: requestIn(chances),
		order: orderIn(chances),
		forSail: isForSail(chances, silence),
		modelText: modelText(s),
		withoutTheName: withoutTheName(s, wake),
		parts: partsOfRequest(s),
		partsListed: partsOfRequest(s, true),
		together: together([s, before]),
		song: songQuestion(n) !== null,
		namesMusic: namesMusic(s),
		percent: percentIn(n),
		readPercent: readPercent(n),
		app: app && APPS.indexOf(app),
		timer: timerOrder(s, wake),
		timerHeard: timerHeard(s, wake),
		timeIn: timeIn(n),
		guide: guideWord(s, wake),
		saidBySail: saidBySail(s, `${before}. ${s}`),
		time: timeAsk(s),
		weather: weatherAsk(s),
		tasks: tasksAsk(s, ['Work', 'Marketing Website ASE', 'Garden', 'Groceries'], 'my list'),
		plainPhrase: plainPhrase(s),
		needsName: needsName(s),
		meant: meantPhrase(s, routines, wake, alike),
		phrase: heardPhrase({ text: s, silenceMs: silence, before: first }, routines, wake, alike),
		noteTitle: noteTitle(s),
		// Fret never cuts an emoji in half.
		clip: clip(s, 12).replace(/[\ud800-\udbff]…$/, '…'),
		welcome: isWelcomeRequest(s),
		// An empty word is in no list, so Fret leaves it out.
		wordsIn: wordsIn(s).filter(Boolean),
		category: guessCategory(s, words(before)),
		reads: readsByName(s),
		serverName: serverName(s)
	};
}
