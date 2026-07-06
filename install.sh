#!/bin/bash

echo "🚀 AI Agent Framework - Installation Script"
echo "==========================================="
echo ""

# 检查Node.js版本
echo "Checking Node.js version..."
node_version=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$node_version" -lt 18 ]; then
    echo "❌ Error: Node.js version 18 or higher is required"
    exit 1
fi
echo "✅ Node.js version: $(node -v)"
echo ""

# 安装根目录依赖
echo "Installing root dependencies..."
npm install
echo ""

# 安装shared依赖
echo "Installing shared package dependencies..."
cd shared && npm install && cd ..
echo ""

# 安装client依赖
echo "Installing client dependencies..."
cd client && npm install && cd ..
echo ""

# 安装server依赖
echo "Installing server dependencies..."
cd server && npm install && cd ..
echo ""

# 创建必要的目录
echo "Creating required directories..."
mkdir -p data/specs
mkdir -p skills
echo ""

echo "✅ Installation complete!"
echo ""
echo "Next steps:"
echo "  1. Copy environment files:"
echo "     cp client/.env.example client/.env"
echo "     cp server/.env.example server/.env"
echo ""
echo "  2. Start development servers:"
echo "     npm run dev"
echo ""
echo "  3. Open http://localhost:5173 in your browser"
echo ""
