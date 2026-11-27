const fs = require("fs");
const path = require("path");

// "vastraking-aaea6"
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "APNI_FIREBASE_PROJECT_ID_YAHAN_DALEIN";
// Apne Firestore collection ka naam (aam taur par "products")
const COLLECTION_NAME = process.env.FIREBASE_PRODUCTS_COLLECTION || "products";

function parseFirestoreValue(field) {
  if (!field) return "";
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (field.doubleValue !== undefined) return Number(field.doubleValue);
  if (field.booleanValue !== undefined) return field.booleanValue;
  if (field.arrayValue && field.arrayValue.values) {
    return field.arrayValue.values.map(parseFirestoreValue);
  }
  return "";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

exports.handler = async (event) => {
  const productId = event.queryStringParameters && event.queryStringParameters.product;
  const htmlPath = path.join(process.cwd(), "index.html");
  let html = fs.readFileSync(htmlPath, "utf8");

  if (!productId) {
    return {
      statusCode: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
      body: html,
    };
  }

  try {
    const firestoreUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${COLLECTION_NAME}/${encodeURIComponent(productId)}`;
    const res = await fetch(firestoreUrl);

    if (res.ok) {
      const doc = await res.json();
      const fields = doc.fields || {};

      // Apne Firestore field names ke hisaab se fallback support
      const name =
        parseFirestoreValue(fields.name) ||
        parseFirestoreValue(fields.title) ||
        "VastraKing Kids & Mens Fashion";
      const description =
        parseFirestoreValue(fields.description) ||
        `Buy ${name} online at best price from VastraKing (vastraking.in). Fast delivery across India.`;
      const price =
        parseFirestoreValue(fields.price) ||
        parseFirestoreValue(fields.salePrice) ||
        parseFirestoreValue(fields.offerPrice) ||
        "";
      const imageRaw =
        parseFirestoreValue(fields.image) ||
        parseFirestoreValue(fields.imageUrl) ||
        (Array.isArray(parseFirestoreValue(fields.images)) ? parseFirestoreValue(fields.images)[0] : "") ||
        "https://vastraking.in/logo.png";

      const image = imageRaw.startsWith("http") ? imageRaw : "https://vastraking.in/logo.png";
      const pageUrl = `https://vastraking.in/?product=${encodeURIComponent(productId)}`;
      const pageTitle = `${name}${price ? ` – ₹${price}` : ""} | VastraKing`;

      const seoTags = `
    <!-- Dynamic SEO & Social Tags by VastraKing Agent -->
    <title>${escapeHtml(pageTitle)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${escapeHtml(pageUrl)}" />
    <meta property="og:type" content="product" />
    <meta property="og:site_name" content="VastraKing" />
    <meta property="og:title" content="${escapeHtml(pageTitle)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(pageUrl)}" />
    <meta property="og:image" content="${escapeHtml(image)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(pageTitle)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(image)}" />
    <script type="application/ld+json">
    ${JSON.stringify({
      "@context": "https://schema.org/",
      "@type": "Product",
      name: name,
      image: [image],
      description: description,
      brand: { "@type": "Brand", name: "VastraKing" },
      offers: {
        "@type": "Offer",
        url: pageUrl,
        priceCurrency: "INR",
        price: String(price || "999"),
        availability: "https://schema.org/InStock",
        itemCondition: "https://schema.org/NewCondition",
      },
    })}
    </script>
      `;

      // Purana <title> hata kar naya SEO block <head> mein dalein
      html = html.replace(/<title>[\s\S]*?<\/title>/i, "");
      html = html.replace(/<head>/i, `<head>\n${seoTags}`);
    }
  } catch (err) {
    console.error("Dynamic SEO error:", err);
  }

  return {
    statusCode: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
    body: html,
  };
};
