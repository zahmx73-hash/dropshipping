import 'dotenv/config';
import { Telegraf } from 'telegraf';
import puppeteer from 'puppeteer';
import fetch from 'node-fetch';

const BOT_TOKEN = process.env.BOT_TOKEN;
const KAKOBUY_AFFCODE = 'xzahm';
const CNFANS_REF = '15748367';
const TIKTOK_LINK = 'https://www.tiktok.com/@dailykakofinds';
const TARGET_CHAT_ID = -1002986384556;

const bot = new Telegraf(BOT_TOKEN);
const userSession = {};
const PHOTO_WAIT = 2000; // ms
let channelAdmins = [];

// Refresh channel admins every hour
async function refreshChannelAdmins() {
  try {
    const admins = await bot.telegram.getChatAdministrators(TARGET_CHAT_ID);
    channelAdmins = admins.map(a => a.user.id);
    console.log('Channel admins:', channelAdmins);
  } catch (e) {
    console.error('Failed to fetch channel admins:', e.message);
  }
}
refreshChannelAdmins();
setInterval(refreshChannelAdmins, 3600 * 1000);

// START command
bot.start(async (ctx) => {
  try {
    await ctx.reply(
      `👋 Welcome to OxyMan Bot!\n\nI help you get product info, links, prices, and more!\nJust type /msg to start.`
    );
  } catch (err) {
    console.error('Error in /start:', err.message);
  }
});

// /msg command
bot.command('msg', async (ctx) => {
  try {
    const userId = ctx.from.id;
    userSession[userId] = { step: 'awaiting_link', photos: [], link: '', timer: null };
    await ctx.reply('🔗 Please send the product link (Weidian only).');
  } catch (err) {
    console.error('Error in /msg:', err.message);
  }
});

// Handle text messages
bot.on('text', async (ctx) => {
  try {
    const userId = ctx.from.id;
    if (!userSession[userId] || userSession[userId].step !== 'awaiting_link') return;

    const link = ctx.message.text.trim();
    if (!link.match(/https?:\/\/weidian\.com/)) {
      await ctx.reply('❌ Invalid link. Please send a link from weidian.com.');
      return;
    }
    userSession[userId].link = link;
    userSession[userId].step = 'awaiting_photos';
    userSession[userId].photos = [];
    await ctx.reply('🖼️ Now send up to 6 photos.');
  } catch (err) {
    console.error('Error handling text:', err.message);
  }
});

// Handle photo messages
bot.on('photo', async (ctx) => {
  try {
    const userId = ctx.from.id;
    if (!userSession[userId] || userSession[userId].step !== 'awaiting_photos') return;

    const photos = ctx.message.photo;
    if (!photos || !photos.length) return;

    const fileId = photos[photos.length - 1].file_id;
    if (userSession[userId].photos.length < 6) {
      userSession[userId].photos.push(fileId);
    }

    if (userSession[userId].timer) clearTimeout(userSession[userId].timer);
    userSession[userId].timer = setTimeout(async () => {
      const session = userSession[userId];
      const outputMessage = await buildOutput(session.link);

      const media = session.photos.map((file_id, idx) => ({
        type: 'photo',
        media: file_id,
        caption: idx === 0 ? outputMessage : undefined,
        parse_mode: idx === 0 ? 'Markdown' : undefined
      }));

      if (media.length && outputMessage.trim()) {
        await bot.telegram.sendMediaGroup(ctx.chat.id, media);

        if (channelAdmins.includes(ctx.from.id)) {
          await bot.telegram.sendMediaGroup(TARGET_CHAT_ID, media);
        }
      } else if (outputMessage.trim()) {
        await ctx.replyWithMarkdown(outputMessage);
      }

      delete userSession[userId];
    }, PHOTO_WAIT);
  } catch (err) {
    console.error('Error handling photo:', err.message);
  }
});

// Extract product ID from Weidian link
function extractProductID(url) {
  const match = url.match(/itemID=(\d+)/);
  return match ? match[1] : null;
}

// Generate platform links
function generateLinks(productID) {
  return {
    cnfans: `https://cnfans.com/product?platform=WEIDIAN&id=${productID}&ref=${CNFANS_REF}`,
    kakobuy: `https://www.kakobuy.com/item/details?url=https%3A%2F%2Fweidian.com%2Fitem.html%3FitemID%3D${productID}&affcode=${KAKOBUY_AFFCODE}`,
  };
}

// Extract price from Weidian using Puppeteer
async function extractPrice(url) {
  try {
    const browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' });

    await page.waitForSelector('span.cur-price.wd-theme__price', { timeout: 5000 });
    const priceCNY = await page.$eval('span.cur-price.wd-theme__price', el =>
      parseFloat(el.textContent.replace(/[^\d.]/g, ''))
    );

    await browser.close();
    return priceCNY;
  } catch (err) {
    console.error('Price extraction failed:', err.message);
    return null;
  }
}

// Convert CNY to USD
async function convertCNYtoUSD(cny) {
  const fallbackRate = 0.14;
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/CNY');
    const data = await res.json();
    if (data && data.rates && typeof data.rates.USD === 'number') {
      return (cny * data.rates.USD).toFixed(2);
    }
    return (cny * fallbackRate).toFixed(2);
  } catch {
    return (cny * fallbackRate).toFixed(2);
  }
}

// Build persuasive message
async function buildOutput(link) {
  try {
    const productID = extractProductID(link);
    const links = generateLinks(productID);

    let priceCNY = 200, priceUSD = (200 * 0.14).toFixed(2);

    if (link.includes('weidian.com')) {
      const price = await extractPrice(link);
      if (price && !isNaN(price)) {
        priceCNY = price;
        priceUSD = await convertCNYtoUSD(priceCNY);
      }
    }

    return `
🔥 **Hot Deal Alert!** 🔥

${links.cnfans ? `🔗 [Check CNFans Now](${links.cnfans})` : ''}
${links.kakobuy ? `🔗 [Grab it on Kakobuy](${links.kakobuy})` : ''}

💶 **Price:** ¥${priceCNY} → $${priceUSD}  
🎁 **Bonus:** 500$ Coupon Bundle + FREE Shipping on your first order!  

🎥 Follow for more amazing deals: [TikTok](${TIKTOK_LINK})  

👉 Ready to buy?  
[Kakobuy Register](https://ikako.vip/r/${KAKOBUY_AFFCODE})  
${links.cnfans ? `[CNFans Register](https://cnfans.com/register?ref=${CNFANS_REF})` : ''}

⏳ Don’t wait! Offers like this go fast!
`;
  } catch (err) {
    console.error('Error building output:', err.message);
    return '⚠️ Failed to fetch product info. Please try again later.';
  }
}

// Keep the bot alive and handle uncaught errors
process.on('uncaughtException', err => console.error('Uncaught Exception:', err));
process.on('unhandledRejection', err => console.error('Unhandled Rejection:', err));

bot.launch()
  .then(() => console.log('Bot is running...'))
  .catch(err => console.error('Bot launch failed:', err));
