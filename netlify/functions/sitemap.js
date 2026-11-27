const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "vastraking-aaea6";
const COLLECTION_NAME = process.env.FIREBASE_PRODUCTS_COLLECTION || "products";

exports.handler = async () => {
  const today = new Date().toISOString().split("T")[0];
  let urls = [
    `  <url>\n    <loc>https://vastraking.in/</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>`,
  ];

  try {
    const listUrl = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/${COLLECTION_NAME}?pageSize=300`;
    const res = await fetch(listUrl);

    if (res.ok) {
      const data = await res.json();
      const documents = data.documents || [];

      for (const doc of documents) {
        const parts = doc.name.split("/");
        const docId = parts[parts.length - 1];
        const updateTime = (doc.updateTime || new Date().toISOString()).split("T")[0];

        urls.push(
          `  <url>\n    <loc>https://vastraking.in/?product=${encodeURIComponent(docId)}</loc>\n    <lastmod>${updateTime}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
        );
      }
    }
  } catch (err) {
    console.error("Sitemap generation error:", err);
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;

  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
    body: xml,
  };
};
