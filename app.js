(() => {
  const input = document.getElementById('photo-upload');
  const status = document.getElementById('status');
  const download = document.getElementById('download');
  const storageKey = 'uploadedPortraitData';
  let downloadUrl;

  const shouldRecord = sessionStorage.getItem('recordPortraitVideo') === '1';
  const saved = sessionStorage.getItem(storageKey);
  if (saved) {
    try {
      const uploadedData = JSON.parse(saved);
      if (uploadedData?.userUploaded && Array.isArray(uploadedData.cells)) {
        window.PORTRAIT_DATA = uploadedData;
        document.body.classList.add('has-photo');
        status.textContent = shouldRecord ? 'Making your video…' : 'Photo ready. Upload another to make a new video.';
      }
    } catch {
      sessionStorage.removeItem(storageKey);
    }
  }

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      status.textContent = 'Please choose an image file.';
      return;
    }

    status.textContent = 'Preparing your photo…';
    const imageUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        const { cols, rows, srcW, srcH, ramp } = window.PORTRAIT_DATA;
        const source = document.createElement('canvas');
        source.width = srcW;
        source.height = srcH;
        const sourceCtx = source.getContext('2d', { willReadFrequently: true });
        sourceCtx.fillStyle = '#000';
        sourceCtx.fillRect(0, 0, srcW, srcH);
        const scale = Math.min(srcW / image.width, srcH / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        sourceCtx.drawImage(image, (srcW - width) / 2, (srcH - height) / 2, width, height);
        const pixels = sourceCtx.getImageData(0, 0, srcW, srcH).data;
        const cells = [];

        for (let row = 0; row < rows; row++) {
          const y0 = Math.floor(row * srcH / rows);
          const y1 = Math.max(y0 + 1, Math.floor((row + 1) * srcH / rows));
          for (let col = 0; col < cols; col++) {
            const x0 = Math.floor(col * srcW / cols);
            const x1 = Math.max(x0 + 1, Math.floor((col + 1) * srcW / cols));
            let total = 0;
            let count = 0;
            for (let y = y0; y < y1; y++) {
              for (let x = x0; x < x1; x++) {
                const p = (y * srcW + x) * 4;
                total += pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114;
                count++;
              }
            }
            const value = total / count;
            if (value < 10) continue;
            const index = Math.min(ramp.length - 1, Math.max(1, Math.round((value / 255) ** 0.9 * (ramp.length - 1))));
            const luminance = Math.min(255, Math.round(50 + value * 0.82));
            cells.push([col, row, index, luminance, 2, 0, 0, 0, 0, 0]);
          }
        }

        const uploadedData = {
          cols, rows, srcW, srcH, ramp,
          userUploaded: true,
          faceCenter: [0.5, 0.5],
          eyes: { left: { cx: 0.5, cy: 0.5 }, right: { cx: 0.5, cy: 0.5 } },
          cells,
        };
        sessionStorage.setItem(storageKey, JSON.stringify(uploadedData));
        sessionStorage.setItem('recordPortraitVideo', '1');
        location.reload();
      } catch (error) {
        status.textContent = error.name === 'QuotaExceededError'
          ? 'Could not prepare this photo. Try a different image.'
          : 'Could not read this photo. Please try another image.';
      } finally {
        URL.revokeObjectURL(imageUrl);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(imageUrl);
      status.textContent = 'Could not open this photo. Please try another image.';
    };
    image.src = imageUrl;
  });

  window.addEventListener('portrait-video-ready', async (event) => {
    try {
      status.textContent = 'Preparing a phone-compatible MP4…';
      const video = await convertToMp4(event.detail.blob, event.detail.mimeType);
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      downloadUrl = URL.createObjectURL(video);
      download.href = downloadUrl;
      download.download = 'ascii-portrait.mp4';
      download.hidden = false;
      status.textContent = 'MP4 video is ready.';
    } catch (error) {
      console.error('MP4 export failed:', error);
      status.textContent = 'Could not create MP4. Check your internet connection and try again.';
    }
  });
  window.addEventListener('portrait-video-error', (event) => {
    status.textContent = event.detail;
  });

  async function convertToMp4(video, mimeType) {
    if (!window.FFmpegWASM) {
      for (const cdn of ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/']) {
        try {
          await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = `${cdn}@ffmpeg/ffmpeg@0.12.10/dist/umd/ffmpeg.js`;
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
          });
          if (window.FFmpegWASM) break;
        } catch {}
      }
      if (!window.FFmpegWASM) throw new Error('Could not load MP4 encoder.');
    }

    const fetchBlobUrl = async (path, type) => {
      for (const cdn of ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/']) {
        try {
          const response = await fetch(`${cdn}${path}`);
          if (!response.ok) continue;
          return URL.createObjectURL(new Blob([await response.arrayBuffer()], { type }));
        } catch {}
      }
      throw new Error('Could not load MP4 encoder from available CDNs.');
    };
    const urls = await Promise.all([
      fetchBlobUrl('@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.js', 'text/javascript'),
      fetchBlobUrl('@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core.wasm', 'application/wasm'),
      fetchBlobUrl('@ffmpeg/ffmpeg@0.12.10/dist/umd/814.ffmpeg.js', 'text/javascript'),
    ]);
    const ffmpeg = new window.FFmpegWASM.FFmpeg();
    try {
      await ffmpeg.load({ coreURL: urls[0], wasmURL: urls[1], classWorkerURL: urls[2] });
      const inputName = mimeType.startsWith('video/mp4') ? 'input.mp4' : 'input.webm';
      await ffmpeg.writeFile(inputName, new Uint8Array(await video.arrayBuffer()));
      await ffmpeg.exec([
        '-i', inputName,
        '-vf', 'scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2',
        '-r', '30', '-c:v', 'libx264', '-profile:v', 'baseline', '-level:v', '3.1',
        '-pix_fmt', 'yuv420p', '-tag:v', 'avc1', '-preset', 'ultrafast', '-crf', '24',
        '-threads', '1', '-movflags', '+faststart', 'output.mp4',
      ]);
      return new Blob([await ffmpeg.readFile('output.mp4')], { type: 'video/mp4' });
    } finally {
      ffmpeg.terminate();
      urls.forEach(URL.revokeObjectURL);
    }
  }
})();
