module.exports = {
    content: ['./index.html', './app.js', './lib/*.js'],
    darkMode: 'class',
    theme: {
        extend: {
            colors: {
                'stitch-bg': '#10141a',
                'stitch-surface': '#181c22',
                'stitch-surface-high': '#262a31',
                'stitch-surface-highest': '#31353c',
                'stitch-primary': '#46f1c5',
                'stitch-on-primary': '#00382b',
                'stitch-secondary': '#ffb95f',
                'stitch-tertiary': '#ffcbc6',
                'stitch-error': '#ffb4ab',
                'stitch-outline': '#3b4a44',
                'stitch-on-surface': '#dfe2eb'
            },
            fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
            borderRadius: { stitch: '0.375rem' }
        }
    }
};
