# Use Node.js 24 with a lightweight Linux environment
FROM node:24-bookworm-slim

# Set the working directory inside the container
WORKDIR /app

# Copy dependency configuration
COPY package.json package-lock.json ./

# Install project dependencies
RUN npm ci --include=dev

# Copy application source code
COPY . .

# Document the application port
EXPOSE 5173

# Start the development server
CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0"]