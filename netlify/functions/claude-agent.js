const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "vastraking-aaea6";
const ORDERS_COLLECTION = process.env.FIREBASE_ORDERS_COLLECTION || "orders";
const PRODUCTS_COLLECTION = process.env.FIREBASE_PRODUCTS_COLLECTION || "products";
const INQUIRIES_COLLECTION = process.env.FIREBASE_INQUIRIES_COLLECTION || "ai_inquiries";
const ALERT_WEBHOOK_URL = process.env.ORDER_ALERT_WEBHOOK_URL || "";

function parseFirestoreDoc(doc) {
  const fields = (doc && doc.fields) || {};
  const out = {};
  for (const [key, val] of Object.entries(fields)) {
    if (val.stringValue !== undefined) out[key] = val.stringValue;
    else if (val.integerValue !== undefined) out[key] = Number(val.integerValue);
    else if (val.doubleValue !== undefined) out[key] = Number(val.doubleValue);
    else if (val.booleanValue !== undefined) out[key] = val.booleanValue;
    else if (val.timestampValue !== undefined) out[key] = val.timestampValue;
    else if (val.arrayValue && Array.isArray(val.arrayValue.values)) {
      out[key] = val.arrayValue.values.map((v) => v.stringValue ?? v.integerValue ?? "");
    }
  }
  return out;
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "boolean") fields[k] = { booleanValue: v };
    else if (typeof v === "number") fields[k] = { integerValue: String(Math.round(v)) };
    else fields[k] = { stringValue: String(v ?? "") };
  }
  return fields;
}

async function fetchOrderById(orderId) {
  if (!FIREBASE_PROJECT_ID || !orderId) return null;
  const cleanId = String(orderId).trim();
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${ORDERS_COLLECTION}/${encodeURIComponent(cleanId)}`;
  const res = await fetch(url);
  if (res.ok) {
    const doc = await res.json();
    return { id: cleanId, ...parseFirestoreDoc(doc) };
  }
  return null;
}

async function fetchProductSummary() {
  if (!FIREBASE_PROJECT_ID) return "";
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${PRODUCTS_COLLECTION}?pageSize=30`;
    const res = await fetch(url);
    if (!res.ok) return "";
    const data = await res.json();
    const docs = data.documents || [];
    return docs
      .slice(0, 20)
      .map((d) => {
        const id = d.name.split("/").pop();
        const p = parseFirestoreDoc(d);
        const title = p.title || p.name || "Product";
        const price = p.salePrice || p.price || "";
        return `- ${title} (ID: ${id}${price ? `, Price: ₹${price}` : ""})`;
      })
      .join("\n");
  } catch {
    return "";
  }
}

function needsOwnerEscalation(text) {
  return /(cancel|refund|complaint|issue|problem|wrong|damage|delay|bulk|wholesale|order)/i.test(
    String(text || "")
  );
}

async function logInquiryAndNotify(payload) {
  if (!FIREBASE_PROJECT_ID) return;
  try {
    const logUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${INQUIRIES_COLLECTION}`;
    await fetch(logUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: toFirestoreFields(payload) }),
    });
  } catch (err) {
    console.error("Firestore inquiry log failed:", err);
  }

  if (ALERT_WEBHOOK_URL) {
    try {
      await fetch(ALERT_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      console.error("Webhook alert failed:", err);
    }
  }
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
      body: "",
    };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ error: "Method not allowed" }),
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ error: "Missing GEMINI_API_KEY in Netlify keys/environment" }),
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const userMessage = String(body.message || "").trim();
    const orderId = String(body.orderId || "").trim();
    const pageUrl = String(body.pageUrl || "https://vastraking.in").slice(0, 300);
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];

    if (!userMessage) {
      return {
        statusCode: 400,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({ error: "Message is required" }),
      };
    }

    const orderData = orderId ? await fetchOrderById(orderId) : null;
    const catalogSnippet = await fetchProductSummary();

    const systemInstruction = `You are the official AI Order & Shopping Assistant for VastraKing (vastraking.in), an Indian casual, winter, and festive clothing store for kids (0-5/6 years) and men (shirts, t-shirts, jeans/cargos).
Reply in clear, friendly Hinglish matching the customer's language/tone.
Store rules to follow accurately:
- Customers can request cancellation within 12 hours of placing an order (before dispatch).
- Payments run via Razorpay; shipping and tracking run via Shiprocket.
- If Matched Order Record is provided, share status, tracking/courier info, and 12-hour cancellation guidance clearly without fabricating fields.
- Keep responses concise, helpful, and focused on conversions and order clarity.

${orderData ? `Matched Order Record:\n${JSON.stringify(orderData, null, 2)}\n` : ""}
${catalogSnippet ? `Active Catalog Snapshot:\n${catalogSnippet}\n` : ""}`;

    const contents = [
      ...history.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: String(m.content || "").slice(0, 1000) }],
      })),
      {
        role: "user",
        parts: [
          {
            text:
              orderId && !orderData
                ? `${userMessage}\n[Customer checked Order ID: ${orderId}, no direct match found in orders collection]`
                : userMessage,
          },
        ],
      },
    ];

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${encodeURIComponent(apiKey)}`;
    const geminiRes = await fetch(geminiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: { maxOutputTokens: 450, temperature: 0.45 },
      }),
    });

    const geminiData = await geminiRes.json();
    if (!geminiRes.ok) {
      return {
        statusCode: 502,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
        body: JSON.stringify({ error: geminiData.error?.message || "Gemini API error" }),
      };
    }

    const replyText =
      geminiData.candidates?.[0]?.content?.parts?.[0]?.text ||
      "Maaf kijiye, abhi jawab generate nahi ho paya. Kripya thodi der baad try karein.";

    if (orderId || needsOwnerEscalation(userMessage)) {
      await logInquiryAndNotify({
        createdAt: new Date().toISOString(),
        orderId: orderId || "",
        orderFound: Boolean(orderData),
        userMessage: userMessage.slice(0, 600),
        aiReply: replyText.slice(0, 800),
        pageUrl,
        source: "vastraking-ai-agent",
      });
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
      body: JSON.stringify({
        reply: replyText,
        orderFound: Boolean(orderData),
      }),
    };
  } catch (err) {
    console.error("Phase 3 agent error:", err);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ error: "Internal server error" }),
    };
  }
};
