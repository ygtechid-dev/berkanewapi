const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = 'uploads/investor/';
    
    // Create directory if it doesn't exist
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    // Generate unique filename
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, file.fieldname + '-' + uniqueSuffix + ext);
  }
});

// File filter for images only
const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed!'), false);
  }
};

const upload = multer({ 
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB limit
  }
});

// Handle file upload for KTP
const uploadKTP = upload.single('link_ktp');

// ==================== INVESTOR TABLE ROUTES ====================

// GET all investors
router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('investor')
      .select(`
        *,
        user_investor:user_investor_id (
          nama_lengkap,
          nomor_hp,
          bank_transfer,
          nomor_rekening,
          no_ktp,
          alamat
        )
      `)
      .order('total_investment', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET investor by ID
router.get('/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('investor')
      .select(`
        *,
        user_investor:user_investor_id (
          *
        )
      `)
      .eq('id_investor', req.params.id)
      .single();

    if (error) {
      return res.status(404).json({ error: 'Investor not found' });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET funding by investor ID
router.get('/:id/funding', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('project_investor_funding')
      .select(`
        *,
        project_barang:project_id (
          kode_project,
          nama_barang,
          harga_barang,
          harga_jual
        )
      `)
      .eq('investor_id', req.params.id)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT update investor financial data
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = { ...req.body };
    
    // Remove fields that shouldn't be updated
    delete updateData.id;
    delete updateData.id_investor; // Don't allow ID changes
    delete updateData.user_investor_id; // Don't allow user reference changes
    delete updateData.created_at;
    
    // Add updated_at timestamp
    updateData.updated_at = new Date().toISOString();
    
    // Validate numeric fields if provided
    const numericFields = [
      'total_investment', 'total_turn_investment', 'total_uang_masuk', 
      'money_in_berkaniaga', 'withdraw', 'total_pembiayaan', 
      'outside_money', 'profit', 'profit_berjalan'
    ];
    
    numericFields.forEach(field => {
      if (updateData[field] !== undefined && updateData[field] !== '') {
        updateData[field] = parseFloat(updateData[field]) || 0;
      }
    });
    
    console.log('Updating investor with data:', updateData);
    
    const { data, error } = await supabase
      .from('investor')
      .update(updateData)
      .eq('id', id)
      .select(`
        *,
        user_investor:user_investor_id (
          nama_lengkap,
          no_ktp,
          alamat,
          bank_transfer,
          nomor_rekening,
          nomor_hp
        )
      `)
      .single();

    if (error) {
      console.error('Supabase error:', error);
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      data,
      message: 'Data investor berhasil diperbarui'
    });
    
  } catch (error) {
    console.error('Server error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ==================== USER_INVESTOR TABLE ROUTES ====================

// GET all user_investor data
router.get('/user_investor', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('user_investor')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET single user_investor by ID
router.get('/user_investor/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const { data, error } = await supabase
      .from('user_investor')
      .select('*')
      .eq('id', id)
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST create new user_investor (with auto-create investor)
router.post('/user_investor', uploadKTP, async (req, res) => {
  console.log('Request body:', req.body);
  console.log('Uploaded file:', req.file);
  
  try {
    // Extract form data
    const formData = { ...req.body };
    
    // Handle file upload - store file path or URL
    if (req.file) {
      formData.link_ktp = `/uploads/investor/${req.file.filename}`;
    }
    
    // Remove fields that shouldn't be in database
    delete formData.password; // Handle password separately if needed
    delete formData.role; // Handle role separately if needed
    delete formData.nomor_login; // Handle login separately if needed
    
    // Validate required fields
    const requiredFields = ['user_id', 'nama_lengkap', 'no_ktp', 'alamat', 'bank_transfer', 'nomor_rekening'];
    const missingFields = requiredFields.filter(field => !formData[field]);
    
    if (missingFields.length > 0) {
      // Clean up uploaded file if validation fails
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      
      return res.status(400).json({ 
        error: `Missing required fields: ${missingFields.join(', ')}` 
      });
    }
    
    console.log('Processed form data:', formData);
    
    // Insert into user_investor table
    const { data, error } = await supabase
      .from('user_investor')
      .insert(formData)
      .select()
      .single();

    if (error) {
      console.error('Supabase error:', error);
      
      // Clean up uploaded file if database insert fails
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      
      return res.status(400).json({ error: error.message });
    }

    // Create record in investor table after successful user_investor creation
    try {
      // Generate investor ID
      const generateInvestorId = () => {
        const timestamp = Date.now().toString();
        const randomNum = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
        return `INVP-${timestamp.slice(-5)}${randomNum}`;
      };

      const investorId = generateInvestorId();

      const investorData = {
        id_investor: investorId,
        nama_investor: formData.nama_lengkap,
        total_investment: 0,
        total_turn_investment: 0,
        total_uang_masuk: 0,
        money_in_berkaniaga: 0,
        withdraw: 0,
        tanggal_join_berkaniaga: new Date().toISOString().split('T')[0], // Current date
        total_pembiayaan: 0,
        outside_money: 0,
        profit: 0,
        profit_berjalan: 0,
        user_investor_id: data.id // Link to user_investor record
      };

      console.log('Creating investor record:', investorData);

      const { data: investorResult, error: investorError } = await supabase
        .from('investor')
        .insert(investorData)
        .select()
        .single();

      if (investorError) {
        console.error('Error creating investor record:', investorError);
        
        // Rollback: Delete the user_investor record if investor creation fails
        await supabase
          .from('user_investor')
          .delete()
          .eq('id', data.id);
        
        // Clean up uploaded file
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        
        return res.status(400).json({ 
          error: `Failed to create investor record: ${investorError.message}` 
        });
      }

      console.log('Investor record created successfully:', investorResult);

      // Return both user_investor and investor data
      res.status(201).json({ 
        data: {
          user_investor: data,
          investor: investorResult
        },
        message: 'Investor berhasil didaftarkan'
      });

    } catch (investorCreationError) {
      console.error('Error in investor creation process:', investorCreationError);
      
      // Rollback: Delete the user_investor record
      try {
        await supabase
          .from('user_investor')
          .delete()
          .eq('id', data.id);
      } catch (rollbackError) {
        console.error('Error during rollback:', rollbackError);
      }
      
      // Clean up uploaded file
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      
      return res.status(500).json({ 
        error: 'Failed to complete investor registration process' 
      });
    }
    
  } catch (error) {
    console.error('Server error:', error);
    
    // Clean up uploaded file if there's an error
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    
    res.status(500).json({ error: error.message });
  }
});

// PUT update user_investor
router.put('/user_investor/:id', uploadKTP, async (req, res) => {
  try {
    const { id } = req.params;
    const formData = { ...req.body };
    
    // Handle file upload if provided
    if (req.file) {
      formData.link_ktp = `/uploads/investor/${req.file.filename}`;
      
      // Optionally, delete old file here
      // You would need to get the old file path first from the database
    }
    
    // Remove fields that shouldn't be updated
    delete formData.password;
    delete formData.role;
    delete formData.nomor_login;
    delete formData.id; // Don't allow ID updates
    delete formData.created_at; // Don't allow created_at updates
    
    // Add updated_at timestamp
    formData.updated_at = new Date().toISOString();
    
    console.log('Updating user_investor with data:', formData);
    
    const { data, error } = await supabase
      .from('user_investor')
      .update(formData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Supabase error:', error);
      
      // Clean up uploaded file if database update fails
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      
      return res.status(400).json({ error: error.message });
    }

    // Update nama_investor in investor table if nama_lengkap changed
    if (formData.nama_lengkap) {
      try {
        await supabase
          .from('investor')
          .update({ 
            nama_investor: formData.nama_lengkap,
            updated_at: new Date().toISOString()
          })
          .eq('user_investor_id', id);
      } catch (updateInvestorError) {
        console.error('Error updating investor name:', updateInvestorError);
        // Continue even if this fails
      }
    }

    res.json({ 
      data,
      message: 'Data investor berhasil diperbarui'
    });
    
  } catch (error) {
    console.error('Server error:', error);
    
    // Clean up uploaded file if there's an error
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    
    res.status(500).json({ error: error.message });
  }
});

// DELETE user_investor (will also delete related investor)
router.delete('/user_investor/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    // First, get the user_investor data to find the file path
    const { data: userInvestorData, error: fetchError } = await supabase
      .from('user_investor')
      .select('link_ktp')
      .eq('id', id)
      .single();
    
    if (fetchError) {
      return res.status(400).json({ error: fetchError.message });
    }
    
    // Delete from investor table first (if exists)
    try {
      await supabase
        .from('investor')
        .delete()
        .eq('user_investor_id', id);
    } catch (investorDeleteError) {
      console.error('Error deleting investor record:', investorDeleteError);
      // Continue even if investor deletion fails
    }
    
    // Delete from user_investor table
    const { error } = await supabase
      .from('user_investor')
      .delete()
      .eq('id', id);

    if (error) {
      return res.status(400).json({ error: error.message });
    }
    
    // Delete associated file if it exists
    if (userInvestorData.link_ktp) {
      const filename = path.basename(userInvestorData.link_ktp);
      const filepath = path.join(__dirname, '../uploads/investor/', filename);
      
      if (fs.existsSync(filepath)) {
        fs.unlinkSync(filepath);
      }
    }

    res.json({ 
      message: 'Investor dan data terkait berhasil dihapus'
    });
    
  } catch (error) {
    console.error('Server error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ==================== ADDITIONAL UTILITY ROUTES ====================

// GET investor dashboard/summary by investor ID
router.get('/:id/dashboard', async (req, res) => {
  try {
    const { id } = req.params;
    
    const { data, error } = await supabase
      .from('investor')
      .select(`
        *,
        user_investor:user_investor_id (
          nama_lengkap,
          nomor_hp,
          bank_transfer,
          nomor_rekening
        )
      `)
      .eq('id', id)
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    // Calculate additional metrics
    const totalReturn = data.profit + data.profit_berjalan;
    const returnPercentage = data.total_investment > 0 
      ? ((totalReturn / data.total_investment) * 100).toFixed(2)
      : 0;
    
    const availableBalance = data.money_in_berkaniaga;
    const activeInvestment = data.total_pembiayaan;

    const dashboard = {
      investor_info: {
        id_investor: data.id_investor,
        nama_investor: data.nama_investor,
        tanggal_join: data.tanggal_join_berkaniaga,
        contact: data.user_investor
      },
      financial_summary: {
        total_investment: data.total_investment,
        total_return: totalReturn,
        return_percentage: parseFloat(returnPercentage),
        available_balance: availableBalance,
        active_investment: activeInvestment,
        total_withdrawn: data.withdraw
      },
      detailed_breakdown: {
        money_in_berkaniaga: data.money_in_berkaniaga,
        outside_money: data.outside_money,
        profit_realized: data.profit,
        profit_running: data.profit_berjalan,
        total_pembiayaan: data.total_pembiayaan
      }
    };

    res.json({ 
      status: 'success',
      data: dashboard 
    });
    
  } catch (error) {
    console.error('Server error:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET investor by user_investor_id
router.get('/user/:user_investor_id/investor', async (req, res) => {
  try {
    const { user_investor_id } = req.params;
    
    const { data, error } = await supabase
      .from('investor')
      .select(`
        *,
        user_investor:user_investor_id (
          *
        )
      `)
      .eq('user_investor_id', user_investor_id)
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Optional: Add endpoint to serve uploaded files
router.get('/uploads/:filename', (req, res) => {
  const filename = req.params.filename;
  const filepath = path.join(__dirname, '../uploads/investor/', filename);
  
  if (fs.existsSync(filepath)) {
    res.sendFile(path.resolve(filepath));
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

module.exports = router;