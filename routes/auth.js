const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');

// POST /api/auth/nasabah/login - Login Nasabah dengan nomor WA
router.post('/nasabah/login', async (req, res) => {
  try {
    const { nomor_wa } = req.body;

    if (!nomor_wa) {
      return res.status(400).json({ error: 'Nomor WhatsApp required' });
    }

    // Cari nasabah berdasarkan nomor WA
    const { data: nasabah, error } = await supabase
      .from('nasabah')
      .select('*')
      .eq('nomor_wa', nomor_wa)
      .single();

    if (error || !nasabah) {
      return res.status(404).json({ 
        error: 'Nasabah tidak ditemukan',
        message: 'Nomor WhatsApp tidak terdaftar dalam sistem'
      });
    }

    // Check if verified
   

    // Remove sensitive data
    delete nasabah.nomor_ktp;
    delete nasabah.foto_ktp;
    delete nasabah.foto_selfie;

    res.json({
      message: 'Login berhasil',
      user: {
        ...nasabah,
        role: 'nasabah'
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/auth/investor/login - Login Investor dengan nomor HP
router.post('/investor/login', async (req, res) => {
  try {
    const { nomor_hp } = req.body;

    if (!nomor_hp) {
      return res.status(400).json({ error: 'Nomor HP required' });
    }

    console.log('====================================');
    console.log('nohpinvestor', nomor_hp);
    console.log('====================================');

    // Clean nomor_hp - hapus spasi, tanda +, dan format konsisten
    const cleanedNomorHp = nomor_hp.toString().trim().replace(/\s+/g, '');
    console.log('Cleaned nomor HP:', cleanedNomorHp);

    // Cari investor dengan berbagai format nomor HP
    const { data: allInvestors, error: fetchAllError } = await supabase
      .from('user_investor')
      .select('*');

    if (fetchAllError) {
      console.error('Error fetching all investors:', fetchAllError);
      return res.status(500).json({ error: fetchAllError.message });
    }

    console.log('Total investors in database:', allInvestors?.length || 0);
    console.log('All investor phone numbers:', allInvestors?.map(inv => ({
      id: inv.id,
      nama: inv.nama_lengkap,
      nomor_hp: inv.nomor_hp,
      nomor_hp_type: typeof inv.nomor_hp
    })));

    // Cari dengan exact match terlebih dahulu
    let { data: userInvestor, error } = await supabase
      .from('user_investor')
      .select('*')
      .eq('nomor_hp', cleanedNomorHp)
      .single();

    if (error && error.code === 'PGRST116') {
      console.log('Exact match not found, trying alternative formats...');
      
      // Coba format alternatif
      const alternativeFormats = [
        nomor_hp, // Original
        cleanedNomorHp, // Cleaned
        cleanedNomorHp.startsWith('0') ? '62' + cleanedNomorHp.substring(1) : cleanedNomorHp, // 0xxx -> 62xxx
        cleanedNomorHp.startsWith('62') ? '0' + cleanedNomorHp.substring(2) : cleanedNomorHp, // 62xxx -> 0xxx
        cleanedNomorHp.startsWith('+62') ? cleanedNomorHp.substring(3) : cleanedNomorHp, // +62xxx -> xxx
        cleanedNomorHp.startsWith('+62') ? '0' + cleanedNomorHp.substring(3) : cleanedNomorHp, // +62xxx -> 0xxx
      ];

      console.log('Trying alternative formats:', alternativeFormats);

      for (const format of alternativeFormats) {
        const { data: foundUser, error: searchError } = await supabase
          .from('user_investor')
          .select('*')
          .eq('nomor_hp', format)
          .maybeSingle(); // Use maybeSingle to avoid error if not found

        if (foundUser) {
          userInvestor = foundUser;
          console.log('Found user with format:', format);
          break;
        }
      }

      // Jika masih belum ketemu, coba dengan LIKE/ILIKE untuk partial match
      if (!userInvestor) {
        console.log('Trying partial match...');
        
        const { data: partialMatches, error: partialError } = await supabase
          .from('user_investor')
          .select('*')
          .or(`nomor_hp.ilike.%${cleanedNomorHp.slice(-8)}%,nomor_hp.ilike.%${cleanedNomorHp}%`);

        if (partialMatches && partialMatches.length > 0) {
          userInvestor = partialMatches[0];
          console.log('Found user with partial match:', userInvestor.nomor_hp);
        }
      }
    }

    if (!userInvestor) {
      console.log('User not found after all attempts');
      return res.status(404).json({ 
        error: 'Investor tidak ditemukan',
        message: 'Nomor HP tidak terdaftar dalam sistem',
        debug: {
          searchedNumber: nomor_hp,
          cleanedNumber: cleanedNomorHp,
          totalInvestorsInDB: allInvestors?.length || 0
        }
      });
    }

    console.log('Found user investor:', {
      id: userInvestor.id,
      nama: userInvestor.nama_lengkap,
      nomor_hp: userInvestor.nomor_hp
    });

    // Get related investor data
    const { data: investorData, error: investorError } = await supabase
      .from('investor')
      .select('*')
      .eq('user_investor_id', userInvestor.id)
      .single();

    if (investorError) {
      console.log('Investor data not found, but user_investor exists');
    }

    // Remove sensitive data if any
    delete userInvestor.link_ktp; // Don't send file paths to frontend

    res.json({
      message: 'Login berhasil',
      user: {
        ...userInvestor,
        role: 'investor',
        investor_data: investorData || null
      }
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ 
      error: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

module.exports = router;