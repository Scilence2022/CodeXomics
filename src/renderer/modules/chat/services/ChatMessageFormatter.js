class ChatMessageFormatter {
  static copyMessage(messageId) {
    const messageElement = document.getElementById(messageId);
    if (messageElement) {
      // Get the text content, stripping HTML but preserving line breaks
      const textContent = messageElement.innerText || messageElement.textContent;

      // Copy to clipboard
      navigator.clipboard
        .writeText(textContent)
        .then(() => {
          // Show brief success indication
          const copyBtn = messageElement.parentElement.querySelector('.copy-message-btn');
          const originalHTML = copyBtn.innerHTML;
          copyBtn.innerHTML = '<i class="fas fa-check"></i>';
          copyBtn.style.color = '#10b981';

          setTimeout(() => {
            copyBtn.innerHTML = originalHTML;
            copyBtn.style.color = '';
          }, 1000);
        })
        .catch(err => {
          console.error('Failed to copy message: ', err);
          // Fallback: select the text
          const range = document.createRange();
          range.selectNodeContents(messageElement);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        });
    }
  }

  /**
   * Enhanced Markdown formatting with proper rendering
   * Handles code blocks, lists, headers, links, tables, and more
   */
  static formatMessage(chat, message) {
    if (!message || typeof message !== 'string') {
      return '';
    }
    // Trim leading/trailing whitespace
    let formattedMessage = message.trim();

    // Strip <think>...</think> blocks from final rendered messages to keep them clean
    formattedMessage = formattedMessage.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

    // Remove common leading whitespace while preserving relative indentation
    const lines = formattedMessage.split('\n');
    if (lines.length > 1) {
      const nonEmptyLines = lines.filter(line => line.trim().length > 0);
      if (nonEmptyLines.length > 0) {
        const minIndent = Math.min(
          ...nonEmptyLines.map(line => {
            const match = line.match(/^(\s*)/);
            return match ? match[1].length : 0;
          })
        );

        if (minIndent > 0) {
          formattedMessage = lines
            .map(line => {
              return line.length > 0 ? line.substring(minIndent) : line;
            })
            .join('\n');
        }
      }
    }

    // Preprocess: Convert relative MCP download URLs to absolute clickable links
    formattedMessage = chat.convertMCPDownloadUrls(formattedMessage);

    // Use marked library for proper Markdown rendering if available
    if (typeof marked !== 'undefined' && marked.parse) {
      try {
        // Configure marked options for better rendering
        marked.setOptions({
          breaks: true, // Enable GFM line breaks
          gfm: true, // Enable GitHub Flavored Markdown
          headerIds: false, // Disable header IDs for security
          mangle: false, // Don't mangle email addresses
          sanitize: false, // We'll handle sanitization separately
          smartLists: true, // Use smarter list behavior
          smartypants: true, // Use smart typography
          xhtml: false, // Don't use XHTML tags
        });

        // Parse markdown to HTML
        const htmlContent = marked.parse(formattedMessage);

        // Sanitize the HTML output to prevent XSS while preserving formatting
        const sanitizedHtml = chat.sanitizeHTML(htmlContent);

        // Post-process to convert any remaining markdown-style MCP links to clickable HTML
        return chat.postProcessMCPLinks(sanitizedHtml);
      } catch (error) {
        console.error('Markdown parsing error:', error);
        // Fallback to basic formatting if marked fails
        const basicHtml = chat.basicMarkdownFormat(formattedMessage);
        return chat.postProcessMCPLinks(basicHtml);
      }
    }

    // Fallback to basic formatting if marked is not available
    const basicHtml = chat.basicMarkdownFormat(formattedMessage);
    return chat.postProcessMCPLinks(basicHtml);
  }

  /**
   * Basic Markdown formatting fallback
   * Used when marked library is not available
   */
  static basicMarkdownFormat(text) {
    return (
      text
        // Code blocks (```)
        .replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>')
        // Inline code
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        // Bold
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_]+)__/g, '<strong>$1</strong>')
        // Italic
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(/_([^_]+)_/g, '<em>$1</em>')
        // Headers
        .replace(/^### (.+)$/gm, '<h3>$1</h3>')
        .replace(/^## (.+)$/gm, '<h2>$1</h2>')
        .replace(/^# (.+)$/gm, '<h1>$1</h1>')
        // Links
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        // Unordered lists
        .replace(/^[*+-] (.+)$/gm, '<li>$1</li>')
        // Ordered lists
        .replace(/^\d+\. (.+)$/gm, '<li>$1</li>')
        // Line breaks
        .replace(/\n/g, '<br>')
    );
  }

  /**
   * Convert relative MCP download URLs to absolute clickable URLs
   * Converts paths like /api/mcp/download/... to full URLs with the MCP server base URL
   * Generates both markdown links (for markdown contexts) and HTML links (for direct HTML contexts)
   */
  static convertMCPDownloadUrls(chat, text) {
    if (!chat.services || !chat.services.file) {
      console.error('[ChatManager] file not initialized');
      return text;
    }
    return chat.services.file.convertMCPDownloadUrls(text);
  }

  /**
   * Post-process HTML to convert remaining markdown-style links to clickable HTML links
   * Called after sanitizeHTML to handle cases where markdown wasn't parsed
   */
  static postProcessMCPLinks(html) {
    if (!html || typeof html !== 'string') {
      return html;
    }

    try {
      // Convert escaped markdown links like [text](url) that weren't rendered
      // This handles cases where content wasn't markdown-parsed
      html = html.replace(/\[([^\]]+)\]\((http[s]?:\/\/[^\s)]+\/api\/mcp\/[^\s)]+)\)/g, (match, label, url) => {
        return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="mcp-download-link">${label}</a>`;
      });

      // Also convert any remaining raw /api/mcp URLs to clickable links
      html = html.replace(/(?<!href="|">)(http[s]?:\/\/[^\s<>"]+\/api\/mcp\/download\/[^\s<>"]+)/g, (match, url) => {
        return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="mcp-download-link">${url}</a>`;
      });

      return html;
    } catch (error) {
      console.error('Error post-processing MCP links:', error);
      return html;
    }
  }

  /**
   * Sanitize HTML to prevent XSS attacks while preserving formatting
   * Allows safe HTML tags and attributes
   */
  static sanitizeHTML(html) {
    // Use DOMPurify via SanitizeService if available (much more robust than manual sanitization)
    if (typeof window !== 'undefined' && window.SanitizeService) {
      return window.SanitizeService.sanitizeMarkdown(html);
    }

    // Fallback: if DOMPurify is available directly
    if (typeof DOMPurify !== 'undefined' && DOMPurify.sanitize) {
      return DOMPurify.sanitize(html, {
        ALLOWED_TAGS: [
          'p',
          'br',
          'strong',
          'b',
          'em',
          'i',
          'u',
          'code',
          'pre',
          'h1',
          'h2',
          'h3',
          'h4',
          'h5',
          'h6',
          'ul',
          'ol',
          'li',
          'a',
          'img',
          'blockquote',
          'hr',
          'table',
          'thead',
          'tbody',
          'tr',
          'th',
          'td',
          'div',
          'span',
          'del',
          'ins',
          'sup',
          'sub',
          'details',
          'summary',
          'mark',
          'kbd',
          'var',
          'cite',
        ],
        ALLOWED_ATTR: ['href', 'title', 'target', 'rel', 'src', 'alt', 'width', 'height', 'class', 'id', 'style'],
        ALLOW_DATA_ATTR: true,
        FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed'],
        ADD_ATTR: ['target'],
      });
    }

    // Last resort fallback: original manual sanitization (less secure than DOMPurify)
    console.warn('[Security] DOMPurify not available, falling back to manual HTML sanitization');
    const allowedTags = [
      'p',
      'br',
      'strong',
      'b',
      'em',
      'i',
      'u',
      'code',
      'pre',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'ul',
      'ol',
      'li',
      'a',
      'img',
      'blockquote',
      'hr',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'div',
      'span',
      'del',
      'ins',
      'sup',
      'sub',
    ];

    const allowedAttributes = {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      code: ['class'],
      pre: ['class'],
      div: ['class', 'style'],
      span: ['class', 'style'],
    };

    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = html;

    const sanitizeNode = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.cloneNode(true);
      }

      if (node.nodeType === Node.ELEMENT_NODE) {
        const tagName = node.tagName.toLowerCase();

        if (!allowedTags.includes(tagName)) {
          const textNode = document.createTextNode(node.textContent);
          return textNode;
        }

        const newElement = document.createElement(tagName);

        if (allowedAttributes[tagName]) {
          Array.from(node.attributes).forEach(attr => {
            if (allowedAttributes[tagName].includes(attr.name)) {
              if (tagName === 'a' && attr.name === 'href') {
                const href = attr.value;
                if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:')) {
                  newElement.setAttribute(attr.name, attr.value);
                }
              } else {
                newElement.setAttribute(attr.name, attr.value);
              }
            }
          });

          if (tagName === 'a' && !newElement.hasAttribute('target')) {
            newElement.setAttribute('target', '_blank');
          }
          if (tagName === 'a' && !newElement.hasAttribute('rel')) {
            newElement.setAttribute('rel', 'noopener noreferrer');
          }
        }

        Array.from(node.childNodes).forEach(child => {
          const sanitizedChild = sanitizeNode(child);
          if (sanitizedChild) {
            newElement.appendChild(sanitizedChild);
          }
        });

        return newElement;
      }

      return null;
    };

    const sanitizedDiv = document.createElement('div');
    Array.from(tempDiv.childNodes).forEach(child => {
      const sanitizedChild = sanitizeNode(child);
      if (sanitizedChild) {
        sanitizedDiv.appendChild(sanitizedChild);
      }
    });

    return sanitizedDiv.innerHTML;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatMessageFormatter;
} else {
  window.ChatMessageFormatter = ChatMessageFormatter;
}
