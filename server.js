require('dotenv').config();
const express = require('express');
const cron    = require('node-cron');
const axios   = require('axios');
const cors    = require('cors');

const app  = express();
app.use(cors());
app.use(express.json());

// ══════════════════════════════════════════════
// CONFIGURAÇÕES — preencha no arquivo .env
// ══════════════════════════════════════════════
const EVO_URL      = process.env.EVO_URL;      // Ex: https://sua-evolution.railway.app
const EVO_KEY      = process.env.EVO_KEY;      // API Key da Evolution API
const EVO_INSTANCE = process.env.EVO_INSTANCE; // Nome da instância (ex: inova)
const PORT         = process.env.PORT || 3000;

// Banco de dados em memória (sincronizado pelo sistema HTML)
let DB = {
  ensaios:    [],
  fundGranu:  [],
  contatos:   [],
  historico:  [],
  ultimoEnvio: null
};

// ══════════════════════════════════════════════
// FUNÇÕES DE ENVIO
// ══════════════════════════════════════════════

async function enviarMensagem(numero, mensagem) {
  try {
    const resp = await axios.post(
      `${EVO_URL}/message/sendText/${EVO_INSTANCE}`,
      {
        number:  '55' + numero.replace(/\D/g, ''),
        text:    mensagem,
        delay:   1000
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'apikey': EVO_KEY
        }
      }
    );
    console.log(`✅ Enviado para ${numero}:`, resp.data?.key?.id || 'ok');
    return { ok: true, id: resp.data?.key?.id };
  } catch (err) {
    console.error(`❌ Erro ao enviar para ${numero}:`, err.response?.data || err.message);
    return { ok: false, erro: err.message };
  }
}

function montarResumoDia(ensaios, afs, data) {
  const total = ensaios.length + afs.length;
  let msg = `🏗️ *INOVA AGREGADOS — Resumo Diário*\n`;
  msg += `📅 *${data}* — ${total} ensaio(s) realizados\n\n`;

  if (ensaios.length > 0) {
    msg += `🔬 *Granulometria (${ensaios.length})*\n`;
    ensaios.forEach(e => {
      msg += `  • ${e.produto} | ${e.origem || '—'} | MF: *${e.mf}*\n`;
    });
  }

  if (afs.length > 0) {
    msg += `\n⚗️ *Granulometria AFS (${afs.length})*\n`;
    afs.forEach(e => {
      msg += `  • ${e.tipo} | MF AFS: *${e.mf}*\n`;
    });
  }

  msg += `\n_Laudos completos disponíveis no sistema INOVA AGREGADOS._`;
  msg += `\n✅ *INOVA AGREGADOS* — Consultoria em Laboratório`;
  return msg;
}

function montarLaudoIndividual(laudo, contato, extra) {
  const emoji = laudo.tipo === 'afs' ? '⚗️' : '🔬';
  let msg = `🏗️ *INOVA AGREGADOS — Laudo de Ensaio*\n\n`;
  msg += `Olá, *${contato.nome}*!\n\n`;
  msg += `${emoji} *Laudo ${laudo.id}*\n`;
  msg += `📦 Material: *${laudo.produto}*\n`;
  msg += `📍 Origem: ${laudo.origem}\n`;
  msg += `📅 Data: ${laudo.data} às ${laudo.hora}\n`;
  msg += `📊 MF: *${laudo.mf ? Number(laudo.mf).toFixed(2) : '—'}*\n`;
  if (extra) msg += `\n📝 _${extra}_\n`;
  msg += `\n✅ *INOVA AGREGADOS* — Consultoria em Laboratório`;
  return msg;
}

async function enviarResumoDiaParaTodos() {
  if (!DB.contatos || DB.contatos.length === 0) {
    console.log('⚠️  Nenhum contato cadastrado para envio automático.');
    return;
  }

  const hoje = new Date().toLocaleDateString('pt-BR');
  console.log(`\n🕕 Iniciando envio automático — ${hoje}`);

  // Filtrar ensaios de hoje
  const ensaiosHoje = DB.ensaios.filter(e => {
    const d = e.data && e.data.includes('-')
      ? new Date(e.data).toLocaleDateString('pt-BR')
      : e.data;
    return d === hoje;
  });

  const afsHoje = DB.fundGranu.filter(e => {
    const d = e.data && e.data.includes('-')
      ? new Date(e.data).toLocaleDateString('pt-BR')
      : e.data;
    return d === hoje;
  });

  const total = ensaiosHoje.length + afsHoje.length;

  if (total === 0) {
    console.log('📭 Nenhum ensaio hoje. Envio cancelado.');
    return;
  }

  // Contatos que recebem resumo ou todos os laudos
  const destinatarios = DB.contatos.filter(c =>
    c.tipo === 'todos' || c.tipo === 'resumo'
  );

  console.log(`📤 Enviando para ${destinatarios.length} contato(s)...`);

  for (const contato of destinatarios) {
    // Filtrar por cliente se necessário
    let ensaiosFiltrados = ensaiosHoje;
    let afsFiltrados = afsHoje;

    if (contato.tipo === 'cliente') {
      ensaiosFiltrados = ensaiosHoje.filter(e => e.cliente === contato.cliente);
      afsFiltrados = afsHoje.filter(e => e.cliente === contato.cliente);
    }

    if (ensaiosFiltrados.length === 0 && afsFiltrados.length === 0) {
      console.log(`⏭️  Sem ensaios para ${contato.nome} hoje.`);
      continue;
    }

    const msg = montarResumoDia(ensaiosFiltrados, afsFiltrados, hoje);
    const resultado = await enviarMensagem(contato.numero, msg);

    // Registrar no histórico
    DB.historico.unshift({
      data: hoje,
      hora: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      nome: contato.nome,
      numero: contato.numero,
      laudo: `RESUMO AUTO (${total} ensaios)`,
      tipo: 'Resumo Automático',
      status: resultado.ok ? '✅ Enviado' : '❌ Falhou: ' + resultado.erro
    });

    // Delay entre envios para não ser bloqueado
    await new Promise(r => setTimeout(r, 2000));
  }

  DB.ultimoEnvio = new Date().toISOString();
  console.log(`✅ Envio automático concluído — ${hoje}`);
}

// ══════════════════════════════════════════════
// AGENDAMENTO CRON — Todo dia às 18:00
// ══════════════════════════════════════════════
cron.schedule('0 18 * * 1-6', () => {
  console.log('⏰ CRON: 18:00 — Disparando envio automático...');
  enviarResumoDiaParaTodos();
}, {
  timezone: 'America/Sao_Paulo'
});

console.log('⏰ Agendamento ativo: envio automático todo dia às 18:00 (Seg-Sáb)');

// ══════════════════════════════════════════════
// ROTAS DA API (chamadas pelo sistema HTML)
// ══════════════════════════════════════════════

// Sincronizar dados do sistema HTML
app.post('/api/sync', (req, res) => {
  const { ensaios, fundGranu, contatos } = req.body;
  if (ensaios)   DB.ensaios   = ensaios;
  if (fundGranu) DB.fundGranu = fundGranu;
  if (contatos)  DB.contatos  = contatos;
  console.log(`🔄 Sync: ${DB.ensaios.length} ensaios, ${DB.contatos.length} contatos`);
  res.json({ ok: true, recebido: { ensaios: DB.ensaios.length, contatos: DB.contatos.length } });
});

// Enviar laudo individual agora
app.post('/api/enviar-laudo', async (req, res) => {
  const { laudo, contatoId, extra } = req.body;
  const contato = DB.contatos.find(c => c.id === contatoId);
  if (!contato) return res.status(404).json({ ok: false, erro: 'Contato não encontrado' });
  if (!laudo)   return res.status(400).json({ ok: false, erro: 'Laudo não informado' });

  const msg = montarLaudoIndividual(laudo, contato, extra);
  const resultado = await enviarMensagem(contato.numero, msg);

  const hoje = new Date().toLocaleDateString('pt-BR');
  DB.historico.unshift({
    data: hoje,
    hora: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    nome: contato.nome,
    numero: contato.numero,
    laudo: laudo.id,
    tipo: laudo.tipoLabel || 'Laudo',
    status: resultado.ok ? '✅ Enviado' : '❌ Falhou'
  });

  res.json({ ok: resultado.ok, historico: DB.historico.slice(0, 50) });
});

// Enviar resumo do dia manualmente
app.post('/api/enviar-resumo', async (req, res) => {
  await enviarResumoDiaParaTodos();
  res.json({ ok: true, historico: DB.historico.slice(0, 50) });
});

// Buscar histórico de envios
app.get('/api/historico', (req, res) => {
  res.json({ ok: true, historico: DB.historico.slice(0, 100) });
});

// Status do servidor
app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    servidor: 'INOVA AGREGADOS — WhatsApp Server',
    versao: '1.0.0',
    contatos: DB.contatos.length,
    ensaios: DB.ensaios.length,
    ultimoEnvio: DB.ultimoEnvio,
    horaServidor: new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
    proximoEnvio: 'Todo dia às 18:00 (Seg-Sáb)'
  });
});

// Health check para Railway
app.get('/', (req, res) => {
  res.send('🏗️ INOVA AGREGADOS — WhatsApp Server rodando!');
});

app.listen(PORT, () => {
  console.log(`\n🚀 INOVA AGREGADOS — WhatsApp Server`);
  console.log(`📡 Rodando na porta ${PORT}`);
  console.log(`🔗 Evolution API: ${EVO_URL || '⚠️  Não configurado'}`);
  console.log(`📱 Instância: ${EVO_INSTANCE || '⚠️  Não configurado'}`);
  console.log(`⏰ Envio automático: todo dia às 18:00\n`);
});
