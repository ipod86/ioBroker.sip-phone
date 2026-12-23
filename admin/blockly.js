'use strict';

/*
 * Blockly blocks of ioBroker.sip-phone: call, call and ask for a key, send keys, hang up, and the result of a call.
 * Loaded by the javascript adapter from /adapter/sip-phone/blockly.js (io-package.json: common.blockly).
 */

if (typeof goog !== 'undefined') {
    goog.provide('Blockly.JavaScript.Sendto');
    goog.require('Blockly.JavaScript');
}

Blockly.Translate =
    Blockly.Translate ||
    function (word, lang) {
        lang = lang || systemLang;
        if (Blockly.Words && Blockly.Words[word]) {
            return Blockly.Words[word][lang] || Blockly.Words[word].en;
        }
        return word;
    };

// --- texts ----------------------------------------------------------------------------------------------------------

Blockly.Words['sipphone_call'] = {
    en: 'call',
    de: 'anrufen',
    ru: 'позвонить',
    pt: 'ligar',
    nl: 'bellen',
    fr: 'appeler',
    it: 'chiama',
    es: 'llamar',
    pl: 'zadzwoń',
    uk: 'зателефонувати',
    'zh-cn': '拨打',
};
Blockly.Words['sipphone_ask'] = {
    en: 'call and ask for a key',
    de: 'anrufen und Taste abfragen',
    ru: 'позвонить и запросить клавишу',
    pt: 'ligar e pedir uma tecla',
    nl: 'bellen en om een toets vragen',
    fr: 'appeler et demander une touche',
    it: 'chiama e chiedi un tasto',
    es: 'llamar y pedir una tecla',
    pl: 'zadzwoń i poproś o klawisz',
    uk: 'зателефонувати й запитати клавішу',
    'zh-cn': '拨打并请求按键',
};
Blockly.Words['sipphone_dtmf'] = {
    en: 'send keys',
    de: 'Tasten senden',
    ru: 'отправить клавиши',
    pt: 'enviar teclas',
    nl: 'toetsen verzenden',
    fr: 'envoyer des touches',
    it: 'invia tasti',
    es: 'enviar teclas',
    pl: 'wyślij klawisze',
    uk: 'надіслати клавіші',
    'zh-cn': '发送按键',
};
Blockly.Words['sipphone_hangup'] = {
    en: 'hang up',
    de: 'auflegen',
    ru: 'положить трубку',
    pt: 'desligar',
    nl: 'ophangen',
    fr: 'raccrocher',
    it: 'riaggancia',
    es: 'colgar',
    pl: 'rozłącz',
    uk: 'покласти слухавку',
    'zh-cn': '挂断',
};
Blockly.Words['sipphone_to'] = {
    en: 'number or contact',
    de: 'Nummer oder Kontakt',
    ru: 'номер или контакт',
    pt: 'número ou contacto',
    nl: 'nummer of contact',
    fr: 'numéro ou contact',
    it: 'numero o contatto',
    es: 'número o contacto',
    pl: 'numer lub kontakt',
    uk: 'номер або контакт',
    'zh-cn': '号码或联系人',
};
Blockly.Words['sipphone_to_list'] = {
    en: 'numbers or contacts (one after the other, separated by commas)',
    de: 'Nummern oder Kontakte (nacheinander, mit Komma getrennt)',
    ru: 'номера или контакты (по очереди, через запятую)',
    pt: 'números ou contactos (um após o outro, separados por vírgulas)',
    nl: 'nummers of contacten (na elkaar, gescheiden door komma’s)',
    fr: 'numéros ou contacts (l’un après l’autre, séparés par des virgules)',
    it: 'numeri o contatti (uno dopo l’altro, separati da virgole)',
    es: 'números o contactos (uno tras otro, separados por comas)',
    pl: 'numery lub kontakty (po kolei, oddzielone przecinkami)',
    uk: 'номери або контакти (по черзі, через кому)',
    'zh-cn': '号码或联系人（依次拨打，用逗号分隔）',
};
Blockly.Words['sipphone_text'] = {
    en: 'text',
    de: 'Text',
    ru: 'текст',
    pt: 'texto',
    nl: 'tekst',
    fr: 'texte',
    it: 'testo',
    es: 'texto',
    pl: 'tekst',
    uk: 'текст',
    'zh-cn': '文本',
};
Blockly.Words['sipphone_repeat'] = {
    en: 'say it times',
    de: 'Text so oft sprechen',
    ru: 'произнести раз',
    pt: 'dizer vezes',
    nl: 'zo vaak uitspreken',
    fr: 'dire fois',
    it: 'pronuncia volte',
    es: 'decir veces',
    pl: 'powiedz razy',
    uk: 'вимовити разів',
    'zh-cn': '播放次数',
};
Blockly.Words['sipphone_answers'] = {
    en: 'answers (1=confirmed, 2=…)',
    de: 'Antworten (1=bestätigt, 2=…)',
    ru: 'ответы (1=подтверждено, 2=…)',
    pt: 'respostas (1=confirmado, 2=…)',
    nl: 'antwoorden (1=bevestigd, 2=…)',
    fr: 'réponses (1=confirmé, 2=…)',
    it: 'risposte (1=confermato, 2=…)',
    es: 'respuestas (1=confirmado, 2=…)',
    pl: 'odpowiedzi (1=potwierdzono, 2=…)',
    uk: 'відповіді (1=підтверджено, 2=…)',
    'zh-cn': '答案（1=已确认，2=…）',
};
Blockly.Words['sipphone_wait'] = {
    en: 'wait for a key (s)',
    de: 'auf Taste warten (s)',
    ru: 'ждать клавишу (с)',
    pt: 'esperar por uma tecla (s)',
    nl: 'op een toets wachten (s)',
    fr: 'attendre une touche (s)',
    it: 'attendi un tasto (s)',
    es: 'esperar una tecla (s)',
    pl: 'czekaj na klawisz (s)',
    uk: 'чекати клавішу (с)',
    'zh-cn': '等待按键（秒）',
};
Blockly.Words['sipphone_speech'] = {
    en: 'also a spoken answer',
    de: 'auch gesprochene Antwort',
    ru: 'также устный ответ',
    pt: 'também resposta falada',
    nl: 'ook een gesproken antwoord',
    fr: 'aussi une réponse parlée',
    it: 'anche risposta parlata',
    es: 'también respuesta hablada',
    pl: 'także odpowiedź głosowa',
    uk: 'також усна відповідь',
    'zh-cn': '也接受语音回答',
};
Blockly.Words['sipphone_digits'] = {
    en: 'keys',
    de: 'Tasten',
    ru: 'клавиши',
    pt: 'teclas',
    nl: 'toetsen',
    fr: 'touches',
    it: 'tasti',
    es: 'teclas',
    pl: 'klawisze',
    uk: 'клавіші',
    'zh-cn': '按键',
};
Blockly.Words['sipphone_then'] = {
    en: 'when done',
    de: 'danach',
    ru: 'по завершении',
    pt: 'quando terminar',
    nl: 'daarna',
    fr: 'ensuite',
    it: 'al termine',
    es: 'al terminar',
    pl: 'po zakończeniu',
    uk: 'після завершення',
    'zh-cn': '完成后',
};
Blockly.Words['sipphone_result'] = {
    en: 'call result',
    de: 'Anrufergebnis',
    ru: 'результат звонка',
    pt: 'resultado da chamada',
    nl: 'resultaat van de oproep',
    fr: 'résultat de l’appel',
    it: 'risultato della chiamata',
    es: 'resultado de la llamada',
    pl: 'wynik połączenia',
    uk: 'результат дзвінка',
    'zh-cn': '通话结果',
};
Blockly.Words['sipphone_r_answer'] = {
    en: 'pressed key',
    de: 'gedrückte Taste',
    ru: 'нажатая клавиша',
    pt: 'tecla premida',
    nl: 'ingedrukte toets',
    fr: 'touche appuyée',
    it: 'tasto premuto',
    es: 'tecla pulsada',
    pl: 'naciśnięty klawisz',
    uk: 'натиснута клавіша',
    'zh-cn': '按下的键',
};
Blockly.Words['sipphone_r_label'] = {
    en: 'answer',
    de: 'Antwort',
    ru: 'ответ',
    pt: 'resposta',
    nl: 'antwoord',
    fr: 'réponse',
    it: 'risposta',
    es: 'respuesta',
    pl: 'odpowiedź',
    uk: 'відповідь',
    'zh-cn': '回答',
};
Blockly.Words['sipphone_r_number'] = {
    en: 'number',
    de: 'Nummer',
    ru: 'номер',
    pt: 'número',
    nl: 'nummer',
    fr: 'numéro',
    it: 'numero',
    es: 'número',
    pl: 'numer',
    uk: 'номер',
    'zh-cn': '号码',
};
Blockly.Words['sipphone_r_result'] = {
    en: 'result (answered, busy, …)',
    de: 'Ergebnis (answered, busy, …)',
    ru: 'результат (answered, busy, …)',
    pt: 'resultado (answered, busy, …)',
    nl: 'resultaat (answered, busy, …)',
    fr: 'résultat (answered, busy, …)',
    it: 'risultato (answered, busy, …)',
    es: 'resultado (answered, busy, …)',
    pl: 'wynik (answered, busy, …)',
    uk: 'результат (answered, busy, …)',
    'zh-cn': '结果（answered、busy…）',
};
Blockly.Words['sipphone_r_seconds'] = {
    en: 'duration (s)',
    de: 'Dauer (s)',
    ru: 'длительность (с)',
    pt: 'duração (s)',
    nl: 'duur (s)',
    fr: 'durée (s)',
    it: 'durata (s)',
    es: 'duración (s)',
    pl: 'czas trwania (s)',
    uk: 'тривалість (с)',
    'zh-cn': '时长（秒）',
};
Blockly.Words['sipphone_r_text'] = {
    en: 'heard text',
    de: 'gehörter Text',
    ru: 'распознанный текст',
    pt: 'texto ouvido',
    nl: 'gehoorde tekst',
    fr: 'texte entendu',
    it: 'testo sentito',
    es: 'texto oído',
    pl: 'usłyszany tekst',
    uk: 'почутий текст',
    'zh-cn': '听到的文本',
};
Blockly.Words['sipphone_r_attempts'] = {
    en: 'attempts',
    de: 'Versuche',
    ru: 'попытки',
    pt: 'tentativas',
    nl: 'pogingen',
    fr: 'tentatives',
    it: 'tentativi',
    es: 'intentos',
    pl: 'próby',
    uk: 'спроби',
    'zh-cn': '尝试次数',
};
Blockly.Words['sipphone_r_error'] = {
    en: 'error',
    de: 'Fehler',
    ru: 'ошибка',
    pt: 'erro',
    nl: 'fout',
    fr: 'erreur',
    it: 'errore',
    es: 'error',
    pl: 'błąd',
    uk: 'помилка',
    'zh-cn': '错误',
};
Blockly.Words['sipphone_r_reason'] = {
    en: 'error reason (NO_ANSWER, …)',
    de: 'Fehlergrund (NO_ANSWER, …)',
    ru: 'причина ошибки (NO_ANSWER, …)',
    pt: 'motivo do erro (NO_ANSWER, …)',
    nl: 'reden van de fout (NO_ANSWER, …)',
    fr: 'raison de l’erreur (NO_ANSWER, …)',
    it: 'motivo dell’errore (NO_ANSWER, …)',
    es: 'motivo del error (NO_ANSWER, …)',
    pl: 'przyczyna błędu (NO_ANSWER, …)',
    uk: 'причина помилки (NO_ANSWER, …)',
    'zh-cn': '错误原因（NO_ANSWER…）',
};
Blockly.Words['sipphone_call_tooltip'] = {
    en: 'Calls a number or contact and speaks the text. With blocks under "when done" the script waits for the end of the call; "call result" then tells how it went.',
    de: 'Ruft eine Nummer oder einen Kontakt an und spricht den Text. Mit Bausteinen unter „danach“ wartet das Skript auf das Ende des Anrufs; „Anrufergebnis“ sagt dann, wie er verlief.',
    ru: 'Звонит на номер или контакт и произносит текст. С блоками в «по завершении» скрипт ждёт конца звонка; «результат звонка» сообщает, как он прошёл.',
    pt: 'Liga para um número ou contacto e diz o texto. Com blocos em «quando terminar» o script espera pelo fim da chamada; «resultado da chamada» diz como correu.',
    nl: 'Belt een nummer of contact en spreekt de tekst uit. Met blokken onder „daarna” wacht het script op het einde van de oproep; „resultaat van de oproep” vertelt hoe het ging.',
    fr: 'Appelle un numéro ou un contact et dit le texte. Avec des blocs sous « ensuite », le script attend la fin de l’appel ; « résultat de l’appel » indique comment il s’est passé.',
    it: 'Chiama un numero o un contatto e pronuncia il testo. Con blocchi in «al termine» lo script attende la fine della chiamata; «risultato della chiamata» dice com’è andata.',
    es: 'Llama a un número o contacto y dice el texto. Con bloques en «al terminar» el script espera el final de la llamada; «resultado de la llamada» indica cómo fue.',
    pl: 'Dzwoni na numer lub do kontaktu i wypowiada tekst. Z blokami w „po zakończeniu” skrypt czeka na koniec połączenia; „wynik połączenia” mówi, jak przebiegło.',
    uk: 'Телефонує на номер або контакт і вимовляє текст. З блоками в «після завершення» скрипт чекає кінця дзвінка; «результат дзвінка» показує, як він пройшов.',
    'zh-cn': '拨打号码或联系人并朗读文本。“完成后”中有积木时，脚本会等待通话结束；“通话结果”说明通话情况。',
};
Blockly.Words['sipphone_ask_tooltip'] = {
    en: 'Calls the numbers one after the other until someone presses a key of the answers (e.g. "1=confirmed"). "call result" gives the pressed key, or the error NO_ANSWER when nobody confirmed.',
    de: 'Ruft die Nummern nacheinander an, bis jemand eine Taste der Antworten drückt (z. B. „1=bestätigt“). „Anrufergebnis“ liefert die gedrückte Taste, oder den Fehler NO_ANSWER, wenn niemand bestätigt hat.',
    ru: 'Звонит по номерам по очереди, пока кто-нибудь не нажмёт клавишу из ответов (например «1=подтверждено»). «результат звонка» даёт нажатую клавишу или ошибку NO_ANSWER, если никто не подтвердил.',
    pt: 'Liga para os números um após o outro até alguém premir uma tecla das respostas (p. ex. «1=confirmado»). «resultado da chamada» dá a tecla premida, ou o erro NO_ANSWER quando ninguém confirmou.',
    nl: 'Belt de nummers na elkaar tot iemand een toets van de antwoorden indrukt (bijv. „1=bevestigd”). „resultaat van de oproep” geeft de ingedrukte toets, of de fout NO_ANSWER als niemand bevestigde.',
    fr: 'Appelle les numéros l’un après l’autre jusqu’à ce que quelqu’un appuie sur une touche des réponses (p. ex. « 1=confirmé »). « résultat de l’appel » donne la touche appuyée, ou l’erreur NO_ANSWER si personne n’a confirmé.',
    it: 'Chiama i numeri uno dopo l’altro finché qualcuno preme un tasto delle risposte (ad es. «1=confermato»). «risultato della chiamata» dà il tasto premuto, o l’errore NO_ANSWER se nessuno ha confermato.',
    es: 'Llama a los números uno tras otro hasta que alguien pulsa una tecla de las respuestas (p. ej. «1=confirmado»). «resultado de la llamada» da la tecla pulsada, o el error NO_ANSWER si nadie confirmó.',
    pl: 'Dzwoni po kolei na numery, aż ktoś naciśnie klawisz z odpowiedzi (np. „1=potwierdzono”). „wynik połączenia” podaje naciśnięty klawisz lub błąd NO_ANSWER, gdy nikt nie potwierdził.',
    uk: 'Телефонує на номери по черзі, доки хтось не натисне клавішу з відповідей (напр. «1=підтверджено»). «результат дзвінка» дає натиснуту клавішу або помилку NO_ANSWER, якщо ніхто не підтвердив.',
    'zh-cn':
        '依次拨打号码，直到有人按下答案中的按键（如“1=已确认”）。“通话结果”给出按下的键；无人确认时给出错误 NO_ANSWER。',
};
Blockly.Words['sipphone_dtmf_tooltip'] = {
    en: 'Sends keys (0-9, *, #) into the running call, e.g. to open the door at an intercom.',
    de: 'Sendet Tasten (0-9, *, #) in das laufende Gespräch, z. B. um an der Sprechanlage die Tür zu öffnen.',
    ru: 'Отправляет клавиши (0-9, *, #) в текущий звонок, например чтобы открыть дверь у домофона.',
    pt: 'Envia teclas (0-9, *, #) para a chamada em curso, p. ex. para abrir a porta num intercomunicador.',
    nl: 'Verzendt toetsen (0-9, *, #) in het lopende gesprek, bijv. om de deur bij een intercom te openen.',
    fr: 'Envoie des touches (0-9, *, #) dans l’appel en cours, p. ex. pour ouvrir la porte d’un interphone.',
    it: 'Invia tasti (0-9, *, #) nella chiamata in corso, ad es. per aprire la porta di un citofono.',
    es: 'Envía teclas (0-9, *, #) a la llamada en curso, p. ej. para abrir la puerta de un interfono.',
    pl: 'Wysyła klawisze (0-9, *, #) do trwającego połączenia, np. aby otworzyć drzwi domofonem.',
    uk: 'Надсилає клавіші (0-9, *, #) у поточний дзвінок, напр. щоб відчинити двері домофона.',
    'zh-cn': '向当前通话发送按键（0-9、*、#），例如在门禁对讲机上开门。',
};
Blockly.Words['sipphone_hangup_tooltip'] = {
    en: 'Ends the running call.',
    de: 'Beendet das laufende Gespräch.',
    ru: 'Завершает текущий звонок.',
    pt: 'Termina a chamada em curso.',
    nl: 'Beëindigt het lopende gesprek.',
    fr: 'Termine l’appel en cours.',
    it: 'Termina la chiamata in corso.',
    es: 'Termina la llamada en curso.',
    pl: 'Kończy trwające połączenie.',
    uk: 'Завершує поточний дзвінок.',
    'zh-cn': '结束当前通话。',
};
Blockly.Words['sipphone_result_tooltip'] = {
    en: 'A value of the result; only inside "when done" of a call block.',
    de: 'Ein Wert des Ergebnisses; nur innerhalb von „danach“ eines Anruf-Bausteins.',
    ru: 'Значение результата; только внутри «по завершении» блока звонка.',
    pt: 'Um valor do resultado; só dentro de «quando terminar» de um bloco de chamada.',
    nl: 'Een waarde van het resultaat; alleen binnen „daarna” van een oproepblok.',
    fr: 'Une valeur du résultat ; uniquement dans « ensuite » d’un bloc d’appel.',
    it: 'Un valore del risultato; solo dentro «al termine» di un blocco di chiamata.',
    es: 'Un valor del resultado; solo dentro de «al terminar» de un bloque de llamada.',
    pl: 'Wartość wyniku; tylko wewnątrz „po zakończeniu” bloku połączenia.',
    uk: 'Значення результату; лише всередині «після завершення» блоку дзвінка.',
    'zh-cn': '结果中的一个值；仅可在通话积木的“完成后”中使用。',
};
Blockly.Words['sipphone_help'] = { en: 'https://github.com/sadam6752-tech/ioBroker.sip-phone#commands-sendto' };

// --- helpers --------------------------------------------------------------------------------------------------------

/** The variable that holds the answer of the adapter inside "when done" */
var SIPPHONE_RESULT = 'sipPhoneResult';

function sipphoneInstances() {
    const options = [];
    if (typeof main !== 'undefined' && main.instances) {
        for (let i = 0; i < main.instances.length; i++) {
            const m = main.instances[i].match(/^system\.adapter\.sip-phone\.(\d+)$/);
            if (m) {
                options.push([`sip-phone.${m[1]}`, `.${m[1]}`]);
            }
        }
    }
    if (!options.length) {
        for (let n = 0; n <= 4; n++) {
            options.push([`sip-phone.${n}`, `.${n}`]);
        }
    }
    return options;
}

function sipphoneHeader(block, title) {
    block
        .appendDummyInput('NAME')
        .appendField(`📞 ${Blockly.Translate(title)}`)
        .appendField(new Blockly.FieldDropdown(sipphoneInstances()), 'INSTANCE');
}

function sipphoneJs() {
    return Blockly.JavaScript;
}

function sipphoneValue(block, name, fallback) {
    const js = sipphoneJs();
    const order = js.ORDER_ATOMIC !== undefined ? js.ORDER_ATOMIC : 0;
    return js.valueToCode(block, name, order) || fallback;
}

function sipphoneShadow(name, text) {
    return `<value name="${name}"><shadow type="text"><field name="TEXT">${text}</field></shadow></value>`;
}

// --- call -----------------------------------------------------------------------------------------------------------

Blockly.Sendto.blocks['sipphone_call'] =
    '<block type="sipphone_call">' +
    '<field name="INSTANCE">.0</field>' +
    '<field name="REPEAT">1</field>' +
    sipphoneShadow('TO', '**9') +
    sipphoneShadow('TEXT', 'Hello from ioBroker') +
    '</block>';

Blockly.Blocks['sipphone_call'] = {
    init: function () {
        sipphoneHeader(this, 'sipphone_call');
        this.appendValueInput('TO').appendField(Blockly.Translate('sipphone_to'));
        this.appendValueInput('TEXT').appendField(Blockly.Translate('sipphone_text'));
        this.appendDummyInput('OPTIONS')
            .appendField(Blockly.Translate('sipphone_repeat'))
            .appendField(new Blockly.FieldNumber(1, 1, 10, 1), 'REPEAT');
        this.appendStatementInput('STATEMENT').appendField(Blockly.Translate('sipphone_then'));
        this.setInputsInline(false);
        this.setPreviousStatement(true, null);
        this.setNextStatement(true, null);
        this.setColour(Blockly.Sendto.HUE);
        this.setTooltip(Blockly.Translate('sipphone_call_tooltip'));
        this.setHelpUrl(Blockly.Translate('sipphone_help'));
    },
};

Blockly.JavaScript['sipphone_call'] = function (block) {
    const instance = block.getFieldValue('INSTANCE');
    const to = sipphoneValue(block, 'TO', "''");
    const text = sipphoneValue(block, 'TEXT', "''");
    const repeat = parseInt(block.getFieldValue('REPEAT'), 10) || 1;
    const statement = sipphoneJs().statementToCode(block, 'STATEMENT');
    const message = `{ to: String(${to}), text: String(${text}), repeat: ${repeat}${statement ? ', wait: true' : ''} }`;
    if (!statement) {
        return `sendTo('sip-phone${instance}', 'call', ${message});\n`;
    }
    // ringing, the text and the longest call: a few minutes
    return (
        `sendTo('sip-phone${instance}', 'call', ${message}, { timeout: 600000 }, async (${SIPPHONE_RESULT}) => {\n` +
        `${statement}});\n`
    );
};

// --- ask ------------------------------------------------------------------------------------------------------------

Blockly.Sendto.blocks['sipphone_ask'] =
    '<block type="sipphone_ask">' +
    '<field name="INSTANCE">.0</field>' +
    '<field name="REPEAT">3</field>' +
    '<field name="TIMEOUT">45</field>' +
    '<field name="SPEECH">FALSE</field>' +
    sipphoneShadow('TO', '**9') +
    sipphoneShadow('TEXT', 'Water alarm in the cellar. Press 1 to confirm.') +
    sipphoneShadow('ANSWERS', '1=confirmed') +
    '</block>';

Blockly.Blocks['sipphone_ask'] = {
    init: function () {
        sipphoneHeader(this, 'sipphone_ask');
        this.appendValueInput('TO').appendField(Blockly.Translate('sipphone_to_list'));
        this.appendValueInput('TEXT').appendField(Blockly.Translate('sipphone_text'));
        this.appendValueInput('ANSWERS').appendField(Blockly.Translate('sipphone_answers'));
        this.appendDummyInput('OPTIONS')
            .appendField(Blockly.Translate('sipphone_repeat'))
            .appendField(new Blockly.FieldNumber(3, 1, 10, 1), 'REPEAT')
            .appendField(Blockly.Translate('sipphone_wait'))
            .appendField(new Blockly.FieldNumber(45, 10, 600, 1), 'TIMEOUT');
        this.appendDummyInput('SPEECH_ROW')
            .appendField(Blockly.Translate('sipphone_speech'))
            .appendField(new Blockly.FieldCheckbox('FALSE'), 'SPEECH');
        this.appendStatementInput('STATEMENT').appendField(Blockly.Translate('sipphone_then'));
        this.setInputsInline(false);
        this.setPreviousStatement(true, null);
        this.setNextStatement(true, null);
        this.setColour(Blockly.Sendto.HUE);
        this.setTooltip(Blockly.Translate('sipphone_ask_tooltip'));
        this.setHelpUrl(Blockly.Translate('sipphone_help'));
    },
};

Blockly.JavaScript['sipphone_ask'] = function (block) {
    const instance = block.getFieldValue('INSTANCE');
    const to = sipphoneValue(block, 'TO', "''");
    const text = sipphoneValue(block, 'TEXT', "''");
    const answers = sipphoneValue(block, 'ANSWERS', "''");
    const repeat = parseInt(block.getFieldValue('REPEAT'), 10) || 3;
    const timeoutSec = parseInt(block.getFieldValue('TIMEOUT'), 10) || 45;
    const speech = block.getFieldValue('SPEECH') === 'TRUE';
    const statement = sipphoneJs().statementToCode(block, 'STATEMENT');
    // "1=confirmed, 2=later" -> { 1: 'confirmed', 2: 'later' }; empty: every key counts, with speech also a yes
    const message =
        '{\n' +
        `    to: String(${to}).split(',').map(s => s.trim()).filter(s => s),\n` +
        `    text: String(${text}),\n` +
        `    answers: Object.fromEntries(String(${answers}).split(',').map(s => s.split('=').map(p => p.trim())).filter(p => p[0]).map(p => [p[0], p[1] || p[0]])),\n` +
        `    repeat: ${repeat},\n` +
        `    timeoutSec: ${timeoutSec},\n` +
        `    speech: ${speech},\n` +
        '}';
    // every number of the list may ring, speak and wait: up to 30 minutes
    return (
        `sendTo('sip-phone${instance}', 'ask', ${message}, { timeout: 1800000 }, async (${SIPPHONE_RESULT}) => {\n` +
        `${statement}});\n`
    );
};

// --- send keys ------------------------------------------------------------------------------------------------------

Blockly.Sendto.blocks['sipphone_dtmf'] =
    '<block type="sipphone_dtmf">' + '<field name="INSTANCE">.0</field>' + sipphoneShadow('DIGITS', '1') + '</block>';

Blockly.Blocks['sipphone_dtmf'] = {
    init: function () {
        sipphoneHeader(this, 'sipphone_dtmf');
        this.appendValueInput('DIGITS').appendField(Blockly.Translate('sipphone_digits'));
        this.setInputsInline(true);
        this.setPreviousStatement(true, null);
        this.setNextStatement(true, null);
        this.setColour(Blockly.Sendto.HUE);
        this.setTooltip(Blockly.Translate('sipphone_dtmf_tooltip'));
        this.setHelpUrl(Blockly.Translate('sipphone_help'));
    },
};

Blockly.JavaScript['sipphone_dtmf'] = function (block) {
    const instance = block.getFieldValue('INSTANCE');
    const digits = sipphoneValue(block, 'DIGITS', "''");
    return `sendTo('sip-phone${instance}', 'sendDtmf', { digits: String(${digits}) });\n`;
};

// --- hang up --------------------------------------------------------------------------------------------------------

Blockly.Sendto.blocks['sipphone_hangup'] =
    '<block type="sipphone_hangup">' + '<field name="INSTANCE">.0</field>' + '</block>';

Blockly.Blocks['sipphone_hangup'] = {
    init: function () {
        sipphoneHeader(this, 'sipphone_hangup');
        this.setPreviousStatement(true, null);
        this.setNextStatement(true, null);
        this.setColour(Blockly.Sendto.HUE);
        this.setTooltip(Blockly.Translate('sipphone_hangup_tooltip'));
        this.setHelpUrl(Blockly.Translate('sipphone_help'));
    },
};

Blockly.JavaScript['sipphone_hangup'] = function (block) {
    const instance = block.getFieldValue('INSTANCE');
    return `sendTo('sip-phone${instance}', 'hangup', {});\n`;
};

// --- result ---------------------------------------------------------------------------------------------------------

Blockly.Sendto.blocks['sipphone_result'] =
    '<block type="sipphone_result">' + '<field name="ATTR">answer</field>' + '</block>';

Blockly.Blocks['sipphone_result'] = {
    init: function () {
        const attrs = ['answer', 'label', 'result', 'number', 'seconds', 'text', 'attempts', 'error', 'reason'];
        this.appendDummyInput()
            .appendField(`📞 ${Blockly.Translate('sipphone_result')}`)
            .appendField(new Blockly.FieldDropdown(attrs.map(a => [Blockly.Translate(`sipphone_r_${a}`), a])), 'ATTR');
        this.setInputsInline(true);
        this.setOutput(true);
        this.setColour(Blockly.Sendto.HUE);
        this.setTooltip(Blockly.Translate('sipphone_result_tooltip'));
        this.setHelpUrl(Blockly.Translate('sipphone_help'));
    },
};

Blockly.JavaScript['sipphone_result'] = function (block) {
    const attr = block.getFieldValue('ATTR');
    const js = sipphoneJs();
    const order = js.ORDER_ATOMIC !== undefined ? js.ORDER_ATOMIC : 0;
    // outside of "when done" there is no result: undefined instead of a ReferenceError
    return [
        `(typeof ${SIPPHONE_RESULT} === 'object' && ${SIPPHONE_RESULT} !== null ? ${SIPPHONE_RESULT}.${attr} : undefined)`,
        order,
    ];
};
