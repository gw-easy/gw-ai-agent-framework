import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';

const router = Router();
const skillsDir = path.join(__dirname, '../../../skills');

// 确保目录存在
if (!fs.existsSync(skillsDir)) {
  fs.mkdirSync(skillsDir, { recursive: true });
}

// GET /api/skills - 获取所有Skills的元数据(发现层)
router.get('/', (req: Request, res: Response) => {
  try {
    const skillDirs = fs.readdirSync(skillsDir, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);
    
    const skills = skillDirs.map(dirName => {
      const skillPath = path.join(skillsDir, dirName, 'SKILL.md');
      if (fs.existsSync(skillPath)) {
        const content = fs.readFileSync(skillPath, 'utf-8');
        // 解析YAML frontmatter
        const metadata = parseSkillMetadata(content);
        return {
          id: dirName,
          ...metadata,
          enabled: true
        };
      }
      return null;
    }).filter(Boolean);
    
    res.json(skills);
  } catch (error) {
    console.error('Error fetching skills:', error);
    res.status(500).json({ error: 'Failed to fetch skills' });
  }
});

// GET /api/skills/:id - 获取完整Skill内容
router.get('/:id', (req: Request, res: Response) => {
  try {
    const skillDir = path.join(skillsDir, req.params.id);
    const skillPath = path.join(skillDir, 'SKILL.md');
    
    if (!fs.existsSync(skillPath)) {
      return res.status(404).json({ error: 'Skill not found' });
    }
    
    const content = fs.readFileSync(skillPath, 'utf-8');
    const { metadata, body } = parseSkillContent(content);
    
    // 读取额外资源
    const resources: any[] = [];
    const resourcesDir = path.join(skillDir, 'references');
    if (fs.existsSync(resourcesDir)) {
      const files = fs.readdirSync(resourcesDir);
      files.forEach(file => {
        const filePath = path.join(resourcesDir, file);
        resources.push({
          name: file,
          path: `/skills/${req.params.id}/references/${file}`,
          type: 'document'
        });
      });
    }
    
    res.json({
      id: req.params.id,
      metadata,
      content: { instructions: body },
      resources
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch skill' });
  }
});

// POST /api/skills - 上传新Skill
router.post('/', (req: Request, res: Response) => {
  try {
    const skillData = req.body;
    const skillId = skillData.id || uuidv4();
    const skillDir = path.join(skillsDir, skillId);
    
    if (!fs.existsSync(skillDir)) {
      fs.mkdirSync(skillDir, { recursive: true });
    }
    
    const skillContent = formatSkillMarkdown({
      name: skillData.name,
      version: skillData.version || '1.0.0',
      description: skillData.description || '',
      category: skillData.category || 'custom',
      author: skillData.author || 'User',
      tags: skillData.tags || [],
      triggerKeywords: skillData.triggerKeywords || [],
      estimatedTokens: skillData.estimatedTokens || 500
    }, skillData.content || '');
    
    const skillPath = path.join(skillDir, 'SKILL.md');
    fs.writeFileSync(skillPath, skillContent);
    
    res.status(201).json({ 
      id: skillId, 
      message: 'Skill created successfully',
      skill: {
        id: skillId,
        name: skillData.name,
        version: skillData.version || '1.0.0',
        description: skillData.description,
        category: skillData.category,
        author: skillData.author,
        tags: skillData.tags,
        triggerKeywords: skillData.triggerKeywords,
        estimatedTokens: skillData.estimatedTokens,
        enabled: true
      }
    });
  } catch (error) {
    console.error('Error creating skill:', error);
    res.status(500).json({ error: 'Failed to create skill' });
  }
});

// DELETE /api/skills/:id - 删除Skill
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const skillDir = path.join(skillsDir, req.params.id);
    
    if (!fs.existsSync(skillDir)) {
      return res.status(404).json({ error: 'Skill not found' });
    }
    
    // 递归删除目录及其内容
    fs.rmSync(skillDir, { recursive: true, force: true });
    
    res.json({ message: 'Skill deleted successfully' });
  } catch (error) {
    console.error('Error deleting skill:', error);
    res.status(500).json({ error: 'Failed to delete skill' });
  }
});

// 辅助函数:解析Skill元数据
function parseSkillMetadata(content: string): any {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return {};
  
  const yaml = match[1];
  const metadata: any = {};
  yaml.split('\n').forEach(line => {
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) return;
    
    const key = line.substring(0, colonIndex).trim();
    const valueStr = line.substring(colonIndex + 1).trim();
    
    // 处理数组格式: [item1, item2, item3]
    if (valueStr.startsWith('[') && valueStr.endsWith(']')) {
      const arrayContent = valueStr.substring(1, valueStr.length - 1);
      metadata[key] = arrayContent.split(',').map(item => item.trim()).filter(item => item.length > 0);
    } else {
      // 处理普通值
      metadata[key] = valueStr;
    }
  });
  
  // 确保 triggerKeywords 和 tags 是数组
  if (metadata.triggerKeywords && !Array.isArray(metadata.triggerKeywords)) {
    metadata.triggerKeywords = [];
  }
  if (metadata.tags && !Array.isArray(metadata.tags)) {
    metadata.tags = [];
  }
  
  return metadata;
}

// 辅助函数:解析完整Skill内容
function parseSkillContent(content: string): { metadata: any; body: string } {
  const match = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    return { metadata: {}, body: content };
  }
  
  const metadata = parseSkillMetadata(content);
  const body = match[2].trim();
  
  return { metadata, body };
}

// 辅助函数:格式化Skill Markdown
function formatSkillMarkdown(metadata: any, body: string): string {
  let yaml = '---\n';
  Object.entries(metadata).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      yaml += `${key}: [${value.join(', ')}]\n`;
    } else {
      yaml += `${key}: ${value}\n`;
    }
  });
  yaml += '---\n\n';
  
  return yaml + body;
}

export default router;
