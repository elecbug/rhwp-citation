import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'styles', test: /\.csl\?raw$/ },
            { name: 'citeproc', test: /node_modules[\\/]citeproc[\\/]/ },
            { name: 'rhwp', test: /node_modules[\\/]@rhwp[\\/]/ },
          ],
        },
      },
    },
  },
})
