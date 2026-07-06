import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { mcpProxyService } from '../services/mcpProxy';

const router = Router();
const mcpConfigDir = path.join(__dirname, '../../../data/mcp-servers');

// 确保目录存在
if (!fs.existsSync(mcpConfigDir)) {
  fs.mkdirSync(mcpConfigDir, { recursive: true });
}

// 从文件系统加载 MCP Server 配置
function loadMCPServers(): any[] {
  try {
    const files = fs.readdirSync(mcpConfigDir);
    return files
      .filter(file => file.endsWith('.json'))
      .map(file => {
        const content = fs.readFileSync(path.join(mcpConfigDir, file), 'utf-8');
        return JSON.parse(content);
      });
  } catch (error) {
    console.error('Error loading MCP servers:', error);
    return [];
  }
}

// 保存 MCP Server 配置到文件
function saveMCPServer(config: any): void {
  const filePath = path.join(mcpConfigDir, `${config.id}.json`);
  fs.writeFileSync(filePath, JSON.stringify(config, null, 2));
}

// 删除 MCP Server 配置文件
function deleteMCPServer(serverId: string): void {
  const filePath = path.join(mcpConfigDir, `${serverId}.json`);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

// GET /api/mcp/servers - 获取所有MCP Server配置
router.get('/servers', (req: Request, res: Response) => {
  const servers = loadMCPServers();
  res.json(servers);
});

// POST /api/mcp/connect - 连接MCP Server
router.post('/connect', async (req: Request, res: Response) => {
  try {
    const config = req.body;
    
    // TODO: 实现真实的MCP连接逻辑
    // 这里先返回模拟响应
    res.json({
      success: true,
      serverId: config.id,
      message: 'MCP server connected (mock)',
      capabilities: {
        tools: true,
        resources: true,
        prompts: true
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to connect MCP server' });
  }
});

// POST /api/mcp/call-tool - 调用MCP工具
router.post('/call-tool', async (req: Request, res: Response) => {
  try {
    const { serverId, toolName, params } = req.body;
    
    // TODO: 实现真实的工具调用逻辑
    res.json({
      success: true,
      result: {
        message: `Tool ${toolName} called successfully (mock)`,
        data: null
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to call tool' });
  }
});

// POST /api/mcp/servers - 添加MCP Server配置
router.post('/servers', (req: Request, res: Response) => {
  try {
    const config = req.body;
    saveMCPServer(config);
    res.status(201).json(config);
  } catch (error) {
    console.error('Error adding MCP server:', error);
    res.status(500).json({ error: 'Failed to add MCP server' });
  }
});

// PUT /api/mcp/servers/:id - 更新MCP Server配置
router.put('/servers/:id', (req: Request, res: Response) => {
  try {
    const servers = loadMCPServers();
    const existingServer = servers.find(s => s.id === req.params.id);
    if (!existingServer) {
      return res.status(404).json({ error: 'Server not found' });
    }
    
    // 合并更新数据
    const updatedConfig = {
      ...existingServer,
      ...req.body,
      id: req.params.id // 确保ID不变
    };
    
    saveMCPServer(updatedConfig);
    res.json(updatedConfig);
  } catch (error) {
    console.error('Error updating MCP server:', error);
    res.status(500).json({ error: 'Failed to update MCP server' });
  }
});

// DELETE /api/mcp/servers/:id - 删除MCP Server配置
router.delete('/servers/:id', (req: Request, res: Response) => {
  try {
    const servers = loadMCPServers();
    const server = servers.find(s => s.id === req.params.id);
    if (!server) {
      return res.status(404).json({ error: 'Server not found' });
    }
    deleteMCPServer(req.params.id);
    res.json({ message: 'Server removed' });
  } catch (error) {
    console.error('Error removing server:', error);
    res.status(500).json({ error: 'Failed to remove server' });
  }
});

// POST /api/mcp-proxy/connect - 通过代理连接MCP Server（stdio）
router.post('/proxy/connect', async (req: Request, res: Response) => {
  try {
    const { serverId, config } = req.body;
    
    if (!serverId || !config || !config.command) {
      return res.status(400).json({ error: 'Missing required fields: serverId and config.command' });
    }
    
    await mcpProxyService.startServer(
      serverId,
      config.command,
      config.args || [],
      config.env
    );
    
    res.json({
      success: true,
      serverId,
      message: 'MCP server started successfully'
    });
  } catch (error) {
    console.error('Error starting MCP server:', error);
    res.status(500).json({ 
      error: error instanceof Error ? error.message : 'Failed to start MCP server' 
    });
  }
});

// POST /api/mcp-proxy/disconnect - 断开MCP Server连接
router.post('/proxy/disconnect', async (req: Request, res: Response) => {
  try {
    const { serverId } = req.body;
    
    if (!serverId) {
      return res.status(400).json({ error: 'Missing serverId' });
    }
    
    await mcpProxyService.stopServer(serverId);
    
    res.json({
      success: true,
      message: 'MCP server stopped'
    });
  } catch (error) {
    console.error('Error stopping MCP server:', error);
    res.status(500).json({ 
      error: error instanceof Error ? error.message : 'Failed to stop MCP server' 
    });
  }
});

// POST /api/mcp-proxy/send - 发送请求到MCP Server
router.post('/proxy/send', async (req: Request, res: Response) => {
  try {
    const { serverId, request } = req.body;
    
    if (!serverId || !request) {
      return res.status(400).json({ error: 'Missing required fields: serverId and request' });
    }
    
    const response = await mcpProxyService.sendRequest(serverId, request);
    res.json(response);
  } catch (error) {
    console.error('Error sending request to MCP server:', error);
    res.status(500).json({ 
      error: error instanceof Error ? error.message : 'Failed to send request' 
    });
  }
});

// POST /api/mcp-proxy/notify - 发送通知到MCP Server
router.post('/proxy/notify', async (req: Request, res: Response) => {
  try {
    const { serverId, notification } = req.body;
    
    if (!serverId || !notification) {
      return res.status(400).json({ error: 'Missing required fields: serverId and notification' });
    }
    
    await mcpProxyService.sendNotification(serverId, notification);
    res.json({ success: true });
  } catch (error) {
    console.error('Error sending notification to MCP server:', error);
    res.status(500).json({ 
      error: error instanceof Error ? error.message : 'Failed to send notification' 
    });
  }
});

// GET /api/mcp-proxy/messages - 获取待处理的消息
router.get('/proxy/messages', (req: Request, res: Response) => {
  try {
    const { serverId } = req.query;
    
    if (!serverId) {
      return res.status(400).json({ error: 'Missing serverId parameter' });
    }
    
    const messages = mcpProxyService.getPendingMessages(serverId as string);
    res.json({ messages });
  } catch (error) {
    console.error('Error getting messages:', error);
    res.status(500).json({ 
      error: error instanceof Error ? error.message : 'Failed to get messages' 
    });
  }
});

// GET /api/mcp-proxy/status - 获取服务器状态
router.get('/proxy/status', (req: Request, res: Response) => {
  try {
    const runningServers = mcpProxyService.getRunningServers();
    res.json({ 
      runningServers,
      count: runningServers.length
    });
  } catch (error) {
    console.error('Error getting server status:', error);
    res.status(500).json({ 
      error: error instanceof Error ? error.message : 'Failed to get server status' 
    });
  }
});

// GET /api/mcp-proxy/init-response - 获取初始化响应
router.get('/proxy/init-response', (req: Request, res: Response) => {
  try {
    const { serverId } = req.query;
    
    if (!serverId) {
      return res.status(400).json({ error: 'Missing serverId parameter' });
    }
    
    const initResponse = mcpProxyService.getInitResponse(serverId as string);
    if (!initResponse) {
      return res.status(404).json({ error: 'Initialization response not found' });
    }
    
    res.json({ initResponse });
  } catch (error) {
    console.error('Error getting init response:', error);
    res.status(500).json({ 
      error: error instanceof Error ? error.message : 'Failed to get init response' 
    });
  }
});

export default router;
