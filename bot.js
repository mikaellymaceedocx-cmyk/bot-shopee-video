require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs-extra');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');

// ==================== CONFIGURAÇÕES ====================
const token = process.env.TELEGRAM_BOT_TOKEN;
const WATERMARK_TEXT = process.env.WATERMARK_TEXT || '@MinhaLoja';
const MAX_VIDEOS = 10; // LIMITE RÍGIDO
const bot = new TelegramBot(token, { polling: true });
const TEMP_DIR = path.join(__dirname, 'temp');
fs.ensureDirSync(TEMP_DIR);

// ==================== ESTADO DO LOTE ====================
let loteAtual = { ativo: false, itens: [] };

console.log(`🚀 Bot Editor Shopee Iniciado!`);
console.log(`💧 Marca d'água: "${WATERMARK_TEXT}" | Limite: ${MAX_VIDEOS} vídeos`);

// ==================== COMANDO /NOVOLOTE ====================
bot.onText(/\/novolote/, (msg) => {
  const chatId = msg.chat.id;
  loteAtual = { ativo: true, itens: [] };
  
  const teclado = {
    reply_markup: {
      keyboard: [['✅ Pronto', '❌ Cancelar Lote']],
      resize_keyboard: true
    }
  };

  bot.sendMessage(chatId, 
    `📦 *NOVO LOTE INICIADO!*\n\n` +
    `Envie seus vídeos (mínimo 1, máximo ${MAX_VIDEOS}).\n` +
    `⚠️ *IMPORTANTE:* Coloque o LINK DA SHOPEE na legenda do vídeo.\n\n` +
    `O bot vai:\n` +
    `1️⃣ Aplicar sua marca d'água\n` +
    `2️⃣ Extrair o link automaticamente\n` +
    `3️⃣ Devolver o vídeo pronto + dados para o App`, 
    { parse_mode: 'Markdown', ...teclado }
  );
});

// ==================== RECEBENDO E EDITANDO VÍDEOS ====================
bot.on('video', async (msg) => {
  const chatId = msg.chat.id;
  
  // Verificações de segurança
  if (!loteAtual.ativo) return bot.sendMessage(chatId, '⚠️ Use /novolote primeiro.');
  if (loteAtual.itens.length >= MAX_VIDEOS) {
    return bot.sendMessage(chatId, `🛑 *LIMITE DE ${MAX_VIDEOS} VÍDEOS ATINGIDO!*\n\nToque em ✅ Pronto para finalizar.`);
  }

  const loadingMsg = await bot.sendMessage(chatId, `⏳ Processando vídeo ${loteAtual.itens.length + 1}/${MAX_VIDEOS}...`);

  try {
    // 1. Extrair dados da legenda
    const caption = msg.caption || '';
    const linkMatch = caption.match(/https?:\/\/s\.shopee\.com\.br\/[a-zA-Z0-9]+/);
    const shopeeLink = linkMatch ? linkMatch[0] : null;
    const cleanCaption = caption.replace(shopeeLink || '', '').trim();

    // 2. Definir caminhos dos arquivos
    const inputPath = path.join(TEMP_DIR, `raw_${Date.now()}.mp4`);
    const outputPath = path.join(TEMP_DIR, `edit_${Date.now()}.mp4`);

    // 3. Baixar vídeo original do Telegram
    const fileLink = await bot.getFileLink(msg.video.file_id);
    const writer = fs.createWriteStream(inputPath);
    const response = await axios({ url: fileLink, method: 'GET', responseType: 'stream' });
    response.data.pipe(writer);
    
    await new Promise((resolve, reject) => {
      writer.on('finish', resolve);
      writer.on('error', reject);
    });

    // 4. Aplicar marca d'água de TEXTO (FFmpeg)
    // x=w-tw-10:y=h-th-10 = Canto inferior direito com margem de 10px
    await new Promise((resolve, reject) => {
      ffmpeg(inputPath)
        .outputOptions([
          `-vf drawtext=text='${WATERMARK_TEXT}':x=w-tw-10:y=h-th-10:fontcolor=white:fontsize=40:box=1:boxcolor=black@0.5:boxborderw=5`
        ])
        .save(outputPath)
        .on('end', resolve)
        .on('error', reject);
    });

    // 5. Enviar vídeo editado de volta
    await bot.sendVideo(chatId, outputPath, { caption: '✅ Vídeo editado com sucesso!' });

    // 6. Enviar BLOCO DE DADOS PRONTO PARA O APP EXTERNO
    let dadosApp = `📋 *DADOS PARA POSTAGEM NO APP:*\n\n`;
    dadosApp += `🔗 *Link Shopee:*\n${shopeeLink || '⚠️ LINK NÃO ENCONTRADO'}\n\n`;
    dadosApp += `📝 *Legenda Sugerida:*\n${cleanCaption}\n\n`;
    dadosApp += `#️⃣ *Hashtags Fixas:*\n#Shopee #Ofertas #Achadinhos #Promocoes`;
    
    await bot.sendMessage(chatId, dadosApp, { parse_mode: 'Markdown' });

    // 7. Salvar na memória do lote e limpar arquivos temporários
    loteAtual.itens.push({
      id: uuidv4(),
      link: shopeeLink,
      caption: cleanCaption,
      videoPath: outputPath
    });

    fs.removeSync(inputPath); // Apaga original
    // Mantemos outputPath caso queira reenviar, mas idealmente apagar após uso

    // Atualizar mensagem de status
    bot.editMessageText(`✅ Vídeo ${loteAtual.itens.length}/${MAX_VIDEOS} processado!`, {
      chat_id: chatId,
      message_id: loadingMsg.message_id
    });

    // Aviso automático se atingiu o limite
    if (loteAtual.itens.length === MAX_VIDEOS) {
      setTimeout(() => {
        bot.sendMessage(chatId, `🛑 *LIMITE ATINGIDO!* Toque em ✅ Pronto para finalizar.`);
      }, 1000);
    }

  } catch (err) {
    console.error('Erro:', err);
    bot.editMessageText(`❌ Erro ao processar: ${err.message}`, {
      chat_id: chatId,
      message_id: loadingMsg.message_id
    });
  }
});

// ==================== FINALIZAR LOTE ====================
bot.onText(/✅ Pronto/, (msg) => {
  const chatId = msg.chat.id;
  
  if (loteAtual.itens.length === 0) {
    return bot.sendMessage(chatId, '❌ Lote vazio! Envie pelo menos 1 vídeo.');
  }

  bot.sendMessage(chatId, 
    `🎉 *LOTE FINALIZADO!*\n\n` +
    `✅ ${loteAtual.itens.length} vídeos editados\n` +
    `📋 Dados enviados acima para copiar\n` +
    `🚀 Agora use seu App externo para postar!`, 
    { parse_mode: 'Markdown' }
  );

  // Remove teclado personalizado
  bot.sendMessage(chatId, 'Teclado removido.', { 
    reply_markup: { remove_keyboard: true } 
  });

  // Reseta o lote
  loteAtual = { ativo: false, itens: [] };
});

// ==================== CANCELAR LOTE ====================
bot.onText(/❌ Cancelar Lote/, (msg) => {
  const chatId = msg.chat.id;
  loteAtual = { ativo: false, itens: [] };
  
  bot.sendMessage(chatId, '🗑️ Lote cancelado com sucesso!', { 
    reply_markup: { remove_keyboard: true } 
  });
});