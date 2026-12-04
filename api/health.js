export default function handler(_req, res) {
  const googleClientId = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
    ''
  ).trim();

  res.status(200).json({
    ok: true,
    relay: true,
    pdfParser: true,
    diskSync: false,
    runtime: 'vercel',
    googleClientId,
  });
}
