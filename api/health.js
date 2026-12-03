export default function handler(_req, res) {
  res.status(200).json({
    ok: true,
    relay: true,
    pdfParser: true,
    diskSync: false,
    runtime: 'vercel',
  });
}
