import type { Profile } from './intelligence';
import { normalize } from './knowledge';

const greeting =
  /^(?:ol+a+|o+i+|alo|boas(?: noites?| tardes?)?|bom dia|boa (?:tarde|noite)|saudacoes(?: cordiais)?|hey mano|hey|entao mano|e ai|kuia|tudo (?:bem|bom|fixe|em cima|em ordem|joia)|como (?:vai|estas?|estao|e que e|e que vai|e que ta)|como e(?=$|[!?.,])|ta (?:tudo )?(?:bem|fixe)|que tal|fala (?:ai|mano)|yha|boas vindas)(?=$|[\s,;!?.:])/;
const thanks =
  /^(?:(?:muito |muitissimo )?obrigad[oa]s?(?: pela (?:ajuda|informacao|atencao|resposta))?|agradeco(?: muito)?|grato|grata|valeu|brigad[oa]|bem haja)$/;
const farewell =
  /^(?:tchau|chau|adeus|ate (?:ja|logo|mais|amanha|breve|a proxima)|fica bem|fique bem|bom resto de dia|falamos depois|abraco|fui)$/;
const informal =
  /^(?:ok(?:ay)?|okey|certo|entendi|percebi|esta bem|ta bom|fixe|bue fixe|show|beleza|combinado|tranquilo|ya|yah|estamos juntos|kamba|mano|👍|🙏)$/;
const identity =
  /^(?:quem (?:es|e|fala|esta a falar|e voce)|qual (?:e )?o (?:teu|seu) nome|(?:es|e) (?:um )?(?:bot|robo|assistente virtual))$/;
export type Social = 'greeting' | 'thanks' | 'bye' | 'informal' | 'identity';

// Strip only standalone social expressions. Keep any actual request for the engine.
export function utterance(input: string) {
  let text = input.normalize('NFC').trim().replace(/\s+/g, ' ');
  let hello = false;
  let social: Social | undefined;
  for (let i = 0; i < 4; i++) {
    const normalized = normalize(text);
    const bare = normalized.replace(/[\s,;!?.:]+$/g, '');
    if (/^(?:ok|certo|fixe)[, ]+obrigad[oa]$/.test(bare))
      return { hello, social: 'thanks' as const, text: '' };
    if (identity.test(bare)) return { hello, social: 'identity' as const, text: '' };
    if (informal.test(bare)) return { hello, social: 'informal' as const, text: '' };
    const first = normalized.split(/[,;!?.:]/, 1)[0].trim();
    const intro = greeting.exec(normalized);
    if (thanks.test(first.replace(/\s*[🙏😊]+$/u, ''))) social = 'thanks';
    else if (farewell.test(first)) social = 'bye';
    else if (intro) {
      social = 'greeting';
      hello = true;
    } else break;
    text = text.slice(social === 'greeting' ? intro![0].length : first.length).replace(/^[\s,;!?.:]+/, '');
    if (
      !text ||
      /^(?:mano|kamba|meu kota|pessoal|contigo|com voce|e tu|e voce|👋|🙏|😊)$/u.test(normalize(text))
    )
      return { hello, social, text: '' };
  }
  return { hello, social: undefined, text };
}

export function voice(a: Profile) {
  const style = normalize([a.tone, a.personality, a.instructions].join(' '));
  const formal = /\b(formal|profissional|respeitoso)\b/.test(style);
  const friendly = !formal && /\b(informal|descontraid[oa]|amigavel|proxim[oa]|alegre)\b/.test(style);
  const brief = /\b(breve|curt[oa]s?|direct[oa]|concis[oa]|objectiv[oa])\b/.test(style);
  const goal = normalize(a.objectives + ' ' + a.instructions);
  const appointments = /agenda|marcacao|marcar/.test(goal) || a.role === 'Agendamento';
  const sales =
    !/\b(?:nao|evit[ae]|sem)\b.{0,32}(?:vend|proposta|compra)/.test(goal) &&
    (/vend|proposta|compra/.test(goal) || a.role === 'Vendedor');
  const company = a.businessName.replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  const link = /^(?:clinica|empresa|loja|farmacia|escola|agencia|oficina|associacao)\b/.test(
    normalize(company),
  )
    ? ' da '
    : /^(?:centro|hospital|banco|instituto|restaurante|hotel)\b/.test(normalize(company))
      ? ' do '
      : ' de ';
  const intro = 'Sou ' + a.name + ', assistente virtual' + (company ? link + company : '') + '.';
  const hello = formal ? 'Saudações!' : friendly ? 'Olá! É um prazer falar consigo.' : 'Olá!';
  const opener = brief
    ? 'Como posso ajudar?'
    : appointments && a.tools.includes('check_availability')
      ? 'Em que posso ajudar com a sua marcação?'
      : sales && a.tools.includes('list_services')
        ? 'Como posso ajudar na escolha do serviço?'
        : formal
          ? 'Em que posso ajudar hoje?'
          : 'Como posso ajudar hoje?';
  return {
    intro,
    hello,
    again: formal ? 'Olá novamente.' : 'Olá de novo!',
    availability: formal
      ? 'Deseja consultar os horários disponíveis para marcação?'
      : 'Quer que consulte os horários disponíveis?',
    proposal: friendly ? 'Quer que prepare uma proposta para si?' : 'Gostaria de receber uma proposta?',
    opener,
    appointments,
    sales,
    thanks: formal ? 'Disponha.' : friendly ? 'De nada! Conte comigo.' : 'De nada! Estou à disposição.',
    bye: friendly ? 'Até já! Fique bem.' : 'Até à próxima! Tenha um bom dia.',
    acknowledgement: formal ? 'Com certeza.' : 'Está bem!',
  };
}

export const transferNotice =
  'Vou passar a conversa para a equipa de atendimento humano. Pode continuar a escrever aqui.';
export const wantsHuman = (msg: string) =>
  /\b(human[oa]|atendente|operador[a]?|pessoa (?:real|da equipa)|falar com (?:uma pessoa|alguem)|falar com (?:o |a )?(?:gerente|responsavel))\b/.test(
    msg,
  );
